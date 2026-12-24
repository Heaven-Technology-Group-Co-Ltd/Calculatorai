// OPT-07.9.4 built-runtime synthetic E2E. Disposable loopback PG/PostgREST/Chromium only.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer, request } from "node:http";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { makeFixture, expectedActiveUsers, expectedFinance, expectedSessions, expectedVisitorChart, expectedFunnel, expectedTraffic } from "./fixture.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const qaFolder = join(root, "supabase", "opt075-qa");
const bin = process.env.PGBIN || "C:\\Program Files\\PostgreSQL\\17\\bin";
const tool = (name) => join(bin, process.platform === "win32" ? name + ".exe" : name);
const runtimeRoot = process.env.OPT793_RUNTIME || join(tmpdir(), "opt793-runtime");
const postgrestBin = process.env.POSTGREST_BIN || join(runtimeRoot, "postgrest.exe");
const chrome = process.env.OPT079_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.OPT079_PLAYWRIGHT || join(runtimeRoot, "node_modules", "playwright-core"));
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|SYSTEMROOT|TEMP|TMP|HOME|WINDIR)$/i.test(key)));
const work = mkdtempSync(join(tmpdir(), "opt794-"));
const cluster = join(work, "db");
const password = randomBytes(24).toString("hex");
const secret = randomBytes(48).toString("hex");
const qaPassword = randomBytes(24).toString("hex");
const reportingMode = process.env.OPT794_REPORTING_RPC === "true";
const DAY = 86400000;
let passed = 0, rest, nextApp, browser, page, dispatch, appServer, gatewayServer, restLog = "", pgPort, origin;
const failures = [];
const ok = (name) => { passed++; process.stdout.write("PASS " + name + "\n"); };

function pg(...args) {
  const out = spawnSync(tool("psql"), args, { cwd: qaFolder, windowsHide: true, encoding: "utf8", timeout: 60000,
    env: { ...baseEnv, PGPASSWORD: password, PGCLIENTENCODING: "UTF8", PGCONNECT_TIMEOUT: "4" }, stdio: ["ignore", "pipe", "pipe"] });
  if (out.error) throw out.error;
  if (out.status !== 0) throw new Error((out.stderr || "psql failed").slice(-1000));
  return out.stdout.trim();
}
const db = (sql) => pg("-h", "127.0.0.1", "-p", pgPort, "-U", "trial", "-XAtq", "-d", "opt075_test", "-c", sql);
const conn = () => ["-h", "127.0.0.1", "-p", pgPort, "-U", "trial", "-XAtq", "-v", "ON_ERROR_STOP=1"];
const sqlArgs = () => ["-h", "127.0.0.1", "-p", pgPort, "-U", "trial", "-XAtq", "-v", "ON_ERROR_STOP=1", "-d", "opt075_test", "-c"];
// Re-anchor all timestamps at one captured instant immediately before a request/DOM phase.
function resetFixture() {
  const fixture = makeFixture(Date.now());
  pg(...sqlArgs(), fixture.sql);
  return fixture;
}
async function until(check, label, timeout = 5000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { last = await check(); if (last) return last; } catch (error) { last = error; } await delay(25); }
  throw new Error("Timed out: " + label + " last=" + String(last));
}
function serviceToken(role, seconds) {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const h = enc({ alg: "HS256", typ: "JWT" }); const p = enc({ role, exp: Math.floor(Date.now() / 1000) + seconds });
  return [h, p, createHmac("sha256", secret).update(h + "." + p).digest("base64url")].join(".");
}
const usd = (value) => "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const scopes = {
  selected: (days) => "Selected · " + days + " days",
  fixed7: "Fixed · last 7 days", fixed30: "Fixed · last 30 days", calendar7: "Fixed · last 7 calendar days",
  allTime: "All time", live5m: "Live · last 5 minutes", latest6: "All time · latest 6",
};
const badge = (scope, text) => ({ scope, text });

async function api(path) {
  const res = await page.evaluate(async (url) => { const r = await fetch(url, { cache: "no-store" }); return { status: r.status, body: await r.json() }; }, path);
  assert.equal(res.status, 200, path); assert.equal(res.body.success, true, path); return res.body.data;
}
async function apiPair(paths) {
  return page.evaluate(async (urls) => Promise.all(urls.map(async (url) => { const r = await fetch(url, { cache: "no-store" }); return { status: r.status, body: await r.json() }; })), paths);
}
async function openTab(label, tab) {
  await page.locator('aside button[class*="navItem"]').filter({ hasText: label }).click();
  await page.waitForURL(origin + "/dashboard/" + tab); await page.locator("main[id]").waitFor();
}
async function chooseRange(label) {
  const button = page.locator("header button").filter({ hasText: label });
  await button.click();
  await until(async () => (await button.getAttribute("aria-pressed")) === "true", "range " + label, 1000);
}
async function readKpis() {
  return page.evaluate(() => Object.fromEntries([...document.querySelectorAll('main [class*="kpiLabel"]')].map((label) => {
    let box = label; while (box && !box.querySelector('[class*="kpiValue"]')) box = box.parentElement;
    const scope = box?.querySelector("[data-scope]");
    return [label.textContent.trim(), { value: box?.querySelector('[class*="kpiValue"]')?.textContent?.trim() ?? null, scope: scope?.getAttribute("data-scope") ?? null, scopeText: scope?.textContent?.trim() ?? null }];
  })));
}
async function waitKpis(expected, label = "KPIs") {
  return until(async () => {
    const got = await readKpis();
    return Object.entries(expected).every(([name, want]) => got[name]?.value === want.value && got[name]?.scope === want.scope && got[name]?.scopeText === want.scopeText) ? got : false;
  }, label + " " + JSON.stringify(expected));
}
async function readScopes() {
  return page.evaluate(() => [...document.querySelectorAll("main [data-scope]")].map((e) => ({ scope: e.getAttribute("data-scope"), text: e.textContent.trim() })));
}
function assertScopes(actual, expected, label) {
  const normalized = (list) => list.map((entry) => entry.scope + "|" + entry.text).sort();
  assert.deepEqual(normalized(actual), normalized(expected), label);
}
async function devices() {
  return page.evaluate(() => {
    const h = [...document.querySelectorAll("main h3")].find((e) => e.textContent.trim() === "Devices");
    const panel = h?.closest('[class*="panel"]');
    if (!panel) return null;
    const badge = panel.querySelector("[data-scope]");
    return { scope: badge?.getAttribute("data-scope"), text: badge?.textContent.trim(), legend: Object.fromEntries([...panel.querySelectorAll('[class*="legendItem"]')].map((item) => [item.querySelector('[class*="legendLabel"]')?.textContent.trim(), item.querySelector('[class*="legendValue"]')?.textContent.trim()])) };
  });
}
async function health() {
  return page.evaluate(() => [...document.querySelectorAll('main [class*="healthItemLabel"]')].map((label) => {
    const item = label.parentElement;
    const scope = item.querySelector("[data-scope]");
    return { label: label.textContent.trim(), value: item.querySelector('[class*="healthItemValue"]')?.textContent.trim(), scope: scope?.getAttribute("data-scope") ?? null, scopeText: scope?.textContent.trim() ?? null };
  }));
}
async function topRows() {
  return page.evaluate(() => {
    const h = [...document.querySelectorAll("main h3")].find((e) => e.textContent.trim() === "Top Pages");
    const panel = h?.closest('[class*="panel"]'); if (!panel) return null;
    return [...panel.querySelectorAll("tbody tr")].map((row) => [...row.cells].map((cell) => cell.textContent.trim()));
  });
}
async function funnelRows() {
  return page.evaluate(() => [...document.querySelectorAll('main [class*="funnelStageRow"]')].map((row) => ({ label: row.querySelector('[class*="funnelStageLabel"]')?.textContent.trim(), count: row.querySelector('[class*="funnelStageCount"]')?.textContent.trim(), pct: row.querySelector('[class*="funnelStagePct"]')?.textContent.trim(), width: row.querySelector('[class*="funnelBarFill"]')?.style.width })));
}
async function formulaCells() {
  return page.evaluate(() => [...document.querySelectorAll('main [class*="heatmapCell"]')].map((e) => ({ title: e.title, count: e.querySelector('[class*="heatmapCount"]')?.textContent.trim(), intensity: e.style.getPropertyValue("--cell-intensity") })));
}
async function geography() {
  return page.evaluate(() => {
    const h = [...document.querySelectorAll("main h3, main [class*=\"panelTitle\"]")].find((e) => e.textContent.trim() === "Geography");
    const panel = h?.tagName === "SPAN" ? h.parentElement?.parentElement : h?.closest('[class*="panel"]'); if (!panel) return null;
    return [...panel.querySelectorAll('[class*="countryRow"]')].map((row) => ({ name: row.querySelector('[class*="countryHeading"] span')?.textContent.trim(), value: row.querySelector('[class*="countryValue"]')?.textContent.trim(), width: row.querySelector('[class*="countryFill"]')?.style.width }));
  });
}
async function planLegend() {
  return page.evaluate(() => {
    const title = [...document.querySelectorAll('main [class*="panelTitle"]')].find((e) => e.textContent.trim() === "Plan Breakdown");
    const panel = title?.parentElement?.parentElement; if (!panel) return null;
    return [...panel.querySelectorAll('[class*="legendItem"]')].map((item) => [item.querySelector('[class*="legendLabel"]')?.textContent.trim(), item.querySelector('[class*="legendValue"]')?.textContent.trim()]);
  });
}
const overviewScopes = (days) => [
  badge("selected", scopes.selected(days)), badge("allTime", scopes.allTime), badge("fixed7", scopes.fixed7), badge("fixed7", scopes.fixed7),
  badge("selected", scopes.selected(days)), badge("calendar7", scopes.calendar7), badge("fixed7", scopes.fixed7),
  badge("fixed30", scopes.fixed30), badge("fixed30", scopes.fixed30), badge("latest6", scopes.latest6),
  badge("live5m", scopes.live5m), badge("selected", scopes.selected(days)),
];
const financeScopes = (days) => [badge("selected", scopes.selected(days)), badge("selected", scopes.selected(days)), badge("selected", scopes.selected(days)), badge("selected", scopes.selected(days)), badge("allTime", scopes.allTime)];
const analyticsScopes = [badge("fixed30", scopes.fixed30), badge("calendar7", scopes.calendar7), badge("fixed7", scopes.fixed7), badge("fixed7", scopes.fixed7), badge("fixed30", scopes.fixed30), badge("fixed30", scopes.fixed30)];
const expectedDevices = { Desktop: "2", Mobile: "3", Tablet: "1" };
const DEVICE_DATA = [{ device: "Desktop", count: 2, value: 33 }, { device: "Mobile", count: 3, value: 50 }, { device: "Tablet", count: 1, value: 17 }];
const overviewKpiExpected = (fixture, days) => {
  const sessions = expectedSessions(fixture);
  return {
    "Active Users": { value: String(expectedActiveUsers(fixture, days)), scope: "selected", scopeText: scopes.selected(days) },
    "Total Users": { value: String(fixture.users.length), scope: "allTime", scopeText: scopes.allTime },
    "Conversion Rate": { value: sessions.conversionRate + "%", scope: "fixed7", scopeText: scopes.fixed7 },
    "Bounce Rate": { value: sessions.bounceRate + "%", scope: "fixed7", scopeText: scopes.fixed7 },
  };
};
const financeKpiExpected = (fixture, days) => {
  const fin = expectedFinance(fixture, days);
  const scope = scopes.selected(days);
  return {
    "Gross payments (selected range)": { value: usd(fin.revenue), scope: "selected", scopeText: scope },
    "ARPU": { value: usd(fin.arpu), scope: "selected", scopeText: scope },
    "Refunds": { value: String(fin.refunds), scope: "selected", scopeText: scope },
  };
};
function assertStats(stats, fixture, days) {
  const fin = expectedFinance(fixture, days), sessions = expectedSessions(fixture);
  assert.equal(stats.totalUsers, fixture.users.length, "total users");
  assert.equal(stats.activeUsers, expectedActiveUsers(fixture, days), "active users " + days);
  assert.equal(stats.activeSessions, sessions.activeSessions, "live active sessions");
  assert.equal(stats.monthlyRevenue, fin.revenue, "gross selected " + days);
  assert.equal(stats.totalPageViews7d, fixture.pageViews.filter((view) => view.ts >= fixture.now - 7 * DAY).length, "fixed rolling 7d views");
  assert.deepEqual(stats.deviceData.map(({ device, count, value }) => ({ device, count, value })), DEVICE_DATA);
  assert.deepEqual(stats.visitorChart, expectedVisitorChart(fixture));
}
function assertFinance(data, fixture, days) {
  const fin = expectedFinance(fixture, days);
  assert.deepEqual(data, { revenue: fin.revenue, arpu: fin.arpu, refunds: fin.refunds, monthlyRevenue: fin.months }, "finance " + days);
}
function assertOverviewDom(kpis, fixture, days, stats, actualDevices, actualHealth, actualTop, actualFunnel, actualScopes) {
  const fin = expectedFinance(fixture, days), sessions = expectedSessions(fixture);
  const expectedKpi = overviewKpiExpected(fixture, days);
  for (const [label, want] of Object.entries(expectedKpi)) assert.deepEqual(kpis[label], want, label);
  assertScopes(actualScopes, overviewScopes(days), "Overview scopes " + days);
  assert.deepEqual(actualDevices, { scope: "fixed7", text: scopes.fixed7, legend: expectedDevices });
  assert.deepEqual(actualHealth.map(({ label, value, scope, scopeText }) => ({ label, value: label === "Server Time" ? "time" : value, scope, scopeText })), [
    { label: "Active Sessions", value: String(sessions.activeSessions), scope: "live5m", scopeText: scopes.live5m },
    { label: "Gross payments (selected range)", value: usd(fin.revenue), scope: "selected", scopeText: scopes.selected(days) },
    { label: "Server Time", value: "time", scope: null, scopeText: null },
  ]);
  assert.match(actualHealth[2].value, /\d/);
  assert.deepEqual(actualTop, expectedTraffic(fixture).topPages.map(({ path, views }) => [path, String(views)]));
  const funnel = expectedFunnel(fixture);
  assert.deepEqual(actualFunnel.map(({ count, pct }) => ({ count, pct })), funnel.map(({ count, percentage }) => ({ count: String(count), pct: percentage + "%" })));
  for (let i = 0; i < funnel.length; i++) {
    const width = parseFloat(actualFunnel[i].width);
    assert.ok(Math.abs(width - funnel[i].count / funnel[0].count * 100) < 0.001, "funnel bar width " + funnel[i].stage + " " + actualFunnel[i].width);
  }
  assert.deepEqual(actualFunnel.map((row) => row.label), funnel.map((row) => row.stage));
  assert.equal(sessions.activeSessions, 2);
  assert.equal(actualHealth[2].value === "--", false);
}

async function exercise() {
  await page.goto(origin + "/login");
  await page.locator("#login-email").fill("opt794-admin@example.invalid");
  await page.locator("#login-password").fill("opt794-fixture-pass");
  await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/sign-in/email"), page.locator('form button[type="submit"]:visible').first().click()]);
  await page.goto(origin + "/dashboard");
  await page.locator("main[id]").waitFor();
  assert.equal(new URL(page.url()).pathname, "/dashboard"); ok("real Better Auth admin login");

  // Change ranges away from the initial default so every measured overview response is a fresh range transition.
  for (const days of [30, 7, 90]) {
    const started = Date.now();
    const fixture = resetFixture();
    const [statsReply, financeReply] = await apiPair(["/api/stats?days=" + days + "&k=0", "/api/finance/revenue?days=" + days + "&k=0"]);
    assert.equal(statsReply.status, 200); assert.equal(financeReply.status, 200);
    assert.equal(statsReply.body.success, true); assert.equal(financeReply.body.success, true);
    assertStats(statsReply.body.data, fixture, days); assertFinance(financeReply.body.data, fixture, days);
    await chooseRange(days + " days");
    const kpis = await waitKpis(overviewKpiExpected(fixture, days), "Overview " + days + "d");
    const actualDevices = await until(async () => { const got = await devices(); return got && JSON.stringify(got.legend) === JSON.stringify(expectedDevices) ? got : false; }, "Devices DOM");
    const actualHealth = await until(async () => { const got = await health(); return got.length === 3 && got[0].value !== "0" && got[1].value.includes("$") && /\d/.test(got[2].value) ? got : false; }, "Health DOM");
    const actualTop = await until(async () => { const got = await topRows(); return got?.length === 4 ? got : false; }, "Top Pages DOM");
    const actualFunnel = await until(async () => { const got = await funnelRows(); return got.length === 4 ? got : false; }, "Funnel DOM");
    const actualScopes = await until(async () => { const got = await readScopes(); return got.length >= 12 ? got : false; }, "Overview scopes");
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 1000, "boundary fixture aged past +1s before read: " + elapsed + "ms");
    assertOverviewDom(kpis, fixture, days, statsReply.body.data, actualDevices, actualHealth, actualTop, actualFunnel, actualScopes);
    ok("Overview " + days + "d fresh: active " + kpis["Active Users"].value + ", gross " + actualHealth[1].value + ", fixed conversion/bounce/devices/traffic/funnel " + elapsed + "ms");
  }

  // Client navigation remounts the provider at the default 7d; then transition 7 -> 30 -> 7 -> 90 through real header controls.
  await openTab("Finance", "finance");
  for (const days of [30, 7, 90]) {
    const started = Date.now();
    const fixture = resetFixture();
    await chooseRange(days + " days");
    const kpis = await waitKpis(financeKpiExpected(fixture, days), "Finance " + days + "d");
    const expectedPlans = expectedSessions(fixture).plans;
    const actualPlans = await until(async () => { const got = await planLegend(); return got?.length === expectedPlans.length ? got : false; }, "Plan legend");
    const actualScopes = await until(async () => { const got = await readScopes(); return got.length >= 5 ? got : false; }, "Finance scopes");
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 1000, "boundary fixture aged past +1s before Finance read: " + elapsed + "ms");
    const fin = expectedFinance(fixture, days);
    for (const [label, want] of Object.entries(financeKpiExpected(fixture, days))) assert.deepEqual(kpis[label], want, label);
    assert.equal(kpis["Churn"].value, "—"); assert.equal(kpis["Churn"].scope, null);
    assertScopes(actualScopes, financeScopes(days), "Finance scopes " + days);
    assert.deepEqual(actualPlans, expectedPlans.map(({ name, value }) => [name, String(value)]));
    assert.deepEqual(fin.months.reduce((sum, month) => sum + month.revenue, 0).toFixed(2), fin.revenue.toFixed(2));
    ok("Finance " + days + "d fresh: " + kpis["Gross payments (selected range)"].value + ", ARPU " + kpis["ARPU"].value + ", refunds " + kpis["Refunds"].value + ", plans all-time " + elapsed + "ms");
  }

  // Fixed analytics APIs: independent truth on one fresh seed.
  {
    const started = Date.now();
    const fixture = resetFixture();
    const [sessionsReply, funnelReply, trafficReply] = await page.evaluate(async () => Promise.all([
      "/api/analytics/sessions?days=90&k=0", "/api/analytics/funnel?days=90&k=0", "/api/analytics/traffic?days=90&k=0",
    ].map(async (url) => { const r = await fetch(url, { cache: "no-store" }); return { status: r.status, body: await r.json() }; })));
    assert.equal(sessionsReply.status, 200); assert.equal(funnelReply.status, 200); assert.equal(trafficReply.status, 200);
    assert.deepEqual(sessionsReply.body.data, expectedSessions(fixture));
    assert.deepEqual(funnelReply.body.data, expectedFunnel(fixture));
    assert.deepEqual(trafficReply.body.data, expectedTraffic(fixture));
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 1000, "boundary fixture aged past +1s before fixed API read: " + elapsed + "ms");
    ok("Fixed APIs under selected 90d: sessions 7d rates 50%/67%/40s + 12 calcs; funnel 30d 11/7/5/2; traffic 30d total 11 TH6 JP4 unknown1 (" + elapsed + "ms)");
  }

  // Analytics DOM: labels and unique fixed widgets on a fresh seed.
  {
    const started = Date.now();
    const fixture = resetFixture();
    await openTab("Analytics", "analytics");
    const sessions = expectedSessions(fixture);
    const expectedCells = sessions.formulas.map(({ name, count }) => ({ title: name + ": " + count, count: String(count), intensity: String(Math.min(count / sessions.formulas[0].count * 100, 100)) }));
    const actualCells = await until(async () => { const got = await formulaCells(); return got.length === expectedCells.length ? got : false; }, "Formula cells");
    const expectedGeo = expectedTraffic(fixture).geography;
    const actualGeo = await until(async () => { const got = await geography(); return got?.length === expectedGeo.length ? got : false; }, "Geography DOM");
    const actualScopes = await until(async () => { const got = await readScopes(); return got.length >= 6 ? got : false; }, "Analytics scopes");
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 1000, "boundary fixture aged past +1s before Analytics read: " + elapsed + "ms");
    assert.deepEqual(actualCells, expectedCells);
    for (let i = 0; i < expectedGeo.length; i++) {
      assert.equal(actualGeo[i].name, expectedGeo[i].country);
      assert.equal(actualGeo[i].value, String(expectedGeo[i].views));
      assert.ok(Math.abs(parseFloat(actualGeo[i].width) - expectedGeo[i].views / expectedGeo[0].views * 100) < 0.001, "geography width " + actualGeo[i].name);
    }
    assertScopes(actualScopes, analyticsScopes, "Analytics scopes");
    assert.deepEqual(await devices(), { scope: "fixed7", text: scopes.fixed7, legend: expectedDevices });
    ok("Analytics fixed widgets: heatmap fixed7 counts 5/3/2/1/1 intensities 100/60/40/20/20; geography fixed30 TH6 JP4 unknown1; 6 fixed labels (" + elapsed + "ms)");
  }
  // Responsive smoke: badges remain visible and the touched layouts do not widen the document at 390px.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [tab, minimumBadges] of [["overview", 12], ["finance", 5], ["analytics", 6]]) {
    await page.goto(origin + "/dashboard/" + tab);
    await page.locator("main[id]").waitFor();
    const layout = await until(async () => {
      const got = await page.evaluate(() => ({ viewport: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, badges: document.querySelectorAll("main [data-scope]").length }));
      return got.badges >= minimumBadges ? got : false;
    }, tab + " mobile badges");
    assert.equal(layout.viewport, 390); assert.ok(layout.scrollWidth <= 390, tab + " horizontal overflow " + layout.scrollWidth);
    ok("mobile 390x844 " + tab + ": " + layout.badges + " visible scope badges, no horizontal overflow");
  }
  assert.deepEqual(failures, []);
  ok("no browser HTTP >=400 or page errors during range transitions");
}

let pgStarted = false;
try {
  for (const getPort of [1, 2]) {
    const listener = createServer((socket) => socket.destroy()); listener.listen(0, "127.0.0.1"); await once(listener, "listening"); const p = String(listener.address().port); await new Promise((r) => listener.close(r)); if (getPort === 1) pgPort = p; else globalThis.restPort = p;
  }
  const restPort = globalThis.restPort;
  const pwfile = join(work, "pg-pass"); writeFileSync(pwfile, password, { mode: 0o600 });
  const pgRun = (name, args) => { const out = spawnSync(tool(name), args, { cwd: work, windowsHide: true, encoding: "utf8", timeout: 60000, env: { ...baseEnv, PGPASSWORD: password, PGCLIENTENCODING: "UTF8" }, stdio: name === "pg_ctl" ? "ignore" : ["ignore", "pipe", "pipe"] }); if (out.error) throw out.error; if (out.status !== 0) throw new Error(name + ": " + (out.stderr || out.stdout).slice(-800)); return out.stdout; };
  pgRun("initdb", ["-D", cluster, "--no-locale", "-E", "UTF8", "-U", "trial", "-A", "scram-sha-256", "--pwfile=" + pwfile, "--no-sync"]);
  pgRun("pg_ctl", ["-D", cluster, "-l", join(work, "postgres.log"), "-w", "-o", "-h 127.0.0.1 -p " + pgPort + " -c jit=off", "start"]); pgStarted = true;
  const connArgs = ["-h", "127.0.0.1", "-p", pgPort, "-U", "trial", "-XAtq", "-v", "ON_ERROR_STOP=1"];
  assert.equal(resolve(pg(...connArgs, "-d", "postgres", "-c", "SHOW data_directory")), resolve(cluster));
  pg(...connArgs, "-d", "postgres", "-c", "CREATE DATABASE opt075_test");
  pg(...connArgs, "-d", "opt075_test", "-f", "tests/bootstrap.sql");
  pg(...connArgs, "-d", "opt075_test", "-f", join(root, "supabase", "migrations", "019_discord_webhook_name.sql"));
  pg(...connArgs, "-d", "opt075_test", "-f", join(root, "supabase", "migrations", "023_site_settings_updated_by.sql"));
  pg(...connArgs, "-d", "opt075_test", "-f", join(root, "supabase", "migrations", "024_admin_mutation_atomicity.sql"));
  pg(...connArgs, "-d", "opt075_test", "-f", join(root, "supabase", "migrations", "025_service_role_grants.sql"));
  pg(...connArgs, "-d", "opt075_test", "-c", "CREATE ROLE opt076 LOGIN PASSWORD '" + qaPassword + "' NOINHERIT; GRANT anon, service_role TO opt076; GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role; GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role; GRANT USAGE ON SCHEMA public TO service_role;");
  resetFixture();
  ok("disposable PG17 cluster + migrations 001-025 + synthetic range fixture");

  const restBase = "http://127.0.0.1:" + restPort;
  rest = spawn(postgrestBin, [], { cwd: work, windowsHide: true, stdio: ["ignore", "ignore", "pipe"], env: { ...baseEnv, PATH: bin + ";" + process.env.PATH, PGRST_SERVER_HOST: "127.0.0.1", PGRST_SERVER_PORT: restPort, PGRST_DB_URI: "postgres://opt076:" + qaPassword + "@127.0.0.1:" + pgPort + "/opt075_test", PGRST_DB_ANON_ROLE: "anon", PGRST_DB_SCHEMAS: "public", PGRST_DB_CONFIG: "false", PGRST_JWT_SECRET: secret, PGRST_DB_POOL: "4", PGRST_LOG_LEVEL: "error" } });
  rest.stderr.on("data", (chunk) => { restLog = (restLog + chunk.toString()).slice(-12000); });
  await once(rest, "spawn");
  await until(async () => { if (rest.exitCode !== null) throw new Error("PostgREST exited: " + restLog); const r = await fetch(restBase + "/", { redirect: "error", signal: AbortSignal.timeout(1500) }); await r.body?.cancel(); return r.ok && (r.headers.get("server") || "").toLowerCase().includes("postgrest"); }, "PostgREST ready", 15000);
  ok("PostgREST 16.8 ready");

  appServer = createServer((req, res) => dispatch ? dispatch(req, res) : (res.writeHead(503), res.end()));
  gatewayServer = createServer((incoming, outgoing) => {
    if (incoming.url?.startsWith("/rest/v1/")) {
      const headers = { ...incoming.headers, host: "127.0.0.1:" + restPort };
      const upstream = request(restBase + incoming.url.slice(8), { method: incoming.method, headers }, (reply) => { outgoing.writeHead(reply.statusCode ?? 502, reply.headers); reply.pipe(outgoing); });
      upstream.on("error", () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end(); }); incoming.pipe(upstream); return;
    }
    outgoing.writeHead(404, { "content-type": "application/json" }); outgoing.end('{"error":"Not found"}');
  });
  appServer.listen(0, "127.0.0.1"); await once(appServer, "listening");
  gatewayServer.listen(0, "127.0.0.1"); await once(gatewayServer, "listening");
  origin = "http://127.0.0.1:" + appServer.address().port;
  const provider = "http://127.0.0.1:" + gatewayServer.address().port;
  delete process.env.P52_REPORTING_RPC; delete process.env.P53_ADMIN_STATE_RPC;
  if (reportingMode) process.env.P52_REPORTING_RPC = "true";
  Object.assign(process.env, { BETTER_AUTH_URL: origin, NEXT_PUBLIC_APP_URL: origin, BETTER_AUTH_TELEMETRY: "0", BETTER_AUTH_SECRET: randomBytes(32).toString("hex"), SUPABASE_URL: provider, SUPABASE_SERVICE_ROLE_KEY: serviceToken("service_role", 3600), NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" });
  nextApp = require("next")({ dev: false, hostname: "127.0.0.1", port: appServer.address().port });
  await nextApp.prepare(); dispatch = nextApp.getRequestHandler();
  browser = await chromium.launch({ executablePath: chrome });
  page = await browser.newPage({ serviceWorkers: "block", locale: "en-US", timezoneId: "Asia/Bangkok" });
  page.setDefaultTimeout(9000);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname === "/api/page-views") return route.fulfill({ status: 200, contentType: "application/json", body: '{"success":true,"data":{"recorded":true}}' });
    return [origin, provider].includes(url.origin) ? route.continue() : route.abort();
  });
  page.on("response", (reply) => { if (reply.status() >= 400) failures.push(reply.status() + " " + new URL(reply.url()).pathname); });
  page.on("pageerror", (error) => failures.push("pageerror " + error.name));
  process.stdout.write("Chromium " + browser.version() + " | P52_REPORTING_RPC=" + (reportingMode ? "true" : "false") + "\n");
  await exercise();
  process.stdout.write("PASS " + passed + " range-contract synthetic checks\n");
} catch (error) {
  process.stderr.write("FAILED " + error.stack + "\n" + (restLog ? "postgrest=" + restLog.slice(-1200) + "\n" : ""));
  if (page) { try { const text = await page.locator("body").innerText({ timeout: 1000 }); process.stderr.write("PAGE " + page.url() + "\n" + text.slice(0, 3200) + "\n"); } catch {} }
  if (failures.length) process.stderr.write("HTTP_ERRORS " + JSON.stringify(failures) + "\n");
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  try { await nextApp?.close(); } catch {}
  try { appServer?.close(); gatewayServer?.close(); } catch {}
  if (rest && rest.exitCode === null) { const stopped = once(rest, "exit"); rest.kill(); await Promise.race([stopped, delay(3000)]); }
  if (pgStarted) { try { spawnSync(tool("pg_ctl"), ["-D", cluster, "-m", "fast", "-w", "stop"], { stdio: "ignore", timeout: 15000 }); } catch {} }
  if (rest?.exitCode === null) { try { rest.kill(); } catch {} }
  await delay(250);
  try { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}
