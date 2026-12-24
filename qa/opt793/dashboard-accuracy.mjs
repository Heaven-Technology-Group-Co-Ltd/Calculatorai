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

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const mode = process.env.OPT795_MODE ?? "fresh";
const flag = (name) => {
  const value = (process.env[name] ?? "false").toLowerCase();
  if (!["false", "true"].includes(value)) throw new Error(name + " must be false or true");
  return value;
};
const p52 = flag("P52_REPORTING_RPC"), p53 = flag("P53_ADMIN_STATE_RPC");
if (!["fresh", "upgrade"].includes(mode)) throw new Error("OPT795_MODE must be fresh or upgrade");
const qaFolder = join(root, "supabase", "opt075-qa");
const bin = process.env.PGBIN || "C:\\Program Files\\PostgreSQL\\17\\bin";
const tool = (name) => join(bin, process.platform === "win32" ? name + ".exe" : name);
const runtimeRoot = process.env.OPT793_RUNTIME || join(tmpdir(), "opt793-runtime");
const postgrestBin = process.env.POSTGREST_BIN || join(runtimeRoot, "postgrest.exe");
const chrome = process.env.OPT079_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.OPT079_PLAYWRIGHT || join(runtimeRoot, "node_modules", "playwright-core"));
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|SYSTEMROOT|TEMP|TMP|HOME|WINDIR)$/i.test(key)));
const work = mkdtempSync(join(tmpdir(), "opt793-"));
const cluster = join(work, "db");
const password = randomBytes(24).toString("hex");
const secret = randomBytes(48).toString("hex");
const qaPassword = randomBytes(24).toString("hex");
const targetId = "07930000-0000-4000-8000-000000000002";
const adminId = "07930000-0000-4000-8000-000000000001";
const DAY = 86400000;
const NOW = Date.now();
let passed = 0, rest, nextApp, browser, page, dispatch, appServer, gatewayServer, restLog = "", pgPort, origin;
const rpcCalls = new Map();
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
async function until(check, label, timeout = 10000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { last = await check(); if (last) return last; } catch (error) { last = error; } await delay(100); }
  throw new Error("Timed out: " + label + " last=" + String(last));
}
function serviceToken(role, seconds) { const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url"); const h = enc({ alg: "HS256", typ: "JWT" }); const p = enc({ role, exp: Math.floor(Date.now() / 1000) + seconds }); return [h, p, createHmac("sha256", secret).update(h + "." + p).digest("base64url")].join("."); }
const month = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString().slice(0, 7);
const payments = [
  { days: 1, cents: 12345, status: "succeeded" }, { days: 2, cents: 2500, status: "partially_refunded" }, { days: 3, cents: 5000, status: "refunded" },
  { days: 4, cents: 9999, status: "failed" }, { days: 5, cents: 1000, status: "pending" }, { days: 10, cents: 10000, status: "succeeded" },
  { days: 25, cents: 5000, status: "succeeded" }, { days: 40, cents: 20000, status: "succeeded" }, { days: 100, cents: 30000, status: "succeeded" },
];
const paidStatuses = new Set(["succeeded", "partially_refunded", "refunded"]);
const refunds = [{ days: 1, status: "processed" }, { days: 2, status: "requested" }, { days: 3, status: "failed" }, { days: 10, status: "processed" }, { days: 40, status: "processed" }, { days: 100, status: "processed" }];
const activeOffsets = [1, 0.08, 3, 20, 45, null, 10, 8];
function expectedRevenue(days) {
  const included = payments.filter((p) => p.days < days && paidStatuses.has(p.status));
  const buckets = new Map();
  for (const p of included) buckets.set(month(p.days), (buckets.get(month(p.days)) || 0) + p.cents);
  return { cents: included.reduce((s, p) => s + p.cents, 0), months: [...buckets].sort(([a], [b]) => a.localeCompare(b)).map(([m, cents]) => ({ month: m, revenue: cents / 100 })) };
}
const expectedRefunds = (days) => refunds.filter((r) => r.days < days && r.status === "processed").length;
const expectedActiveUsers = (days) => activeOffsets.filter((d) => d !== null && d < days).length;
const visitSeeds = [[4,"s1"],[2,"s1"],[90,"s2"],[180,"s3"],[175,"s3"],[170,"s3"],[240,"s4"],[0.5,null],[90,null]];
function expectedVisitorChart() {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const first = new Date(NOW); first.setHours(0, 0, 0, 0); first.setDate(first.getDate() - 6);
  return Array.from({ length: 7 }, (_, offset) => {
    const from = new Date(first); from.setDate(from.getDate() + offset); const until = new Date(from); until.setDate(until.getDate() + 1);
    const ids = new Set(); let anonymous = 0, pageViews = 0;
    for (const [minutes, id] of visitSeeds) { const stamp = NOW - minutes * 60000; if (stamp < from.getTime() || stamp >= until.getTime()) continue; pageViews++; if (id === null) anonymous++; else ids.add(id); }
    const date = [from.getFullYear(), String(from.getMonth() + 1).padStart(2, "0"), String(from.getDate()).padStart(2, "0")].join("-");
    return { day: names[from.getDay()], date, visitors: ids.size + anonymous, pageViews, views: pageViews };
  });
}
const usd = (value) => "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function api(path) {
  const res = await page.evaluate(async (url) => { const r = await fetch(url, { cache: "no-store" }); return { status: r.status, body: await r.json() }; }, path);
  assert.equal(res.status, 200, path); assert.equal(res.body.success, true, path); return res.body.data;
}
async function openTab(label, tab) {
  await page.locator('aside button[class*="navItem"]').filter({ hasText: label }).click();
  await page.waitForURL(origin + "/dashboard/" + tab); await page.waitForLoadState("networkidle"); await page.locator("main[id]").waitFor();
}
async function kpiMap() {
  return page.evaluate(() => Object.fromEntries([...document.querySelectorAll('main [class*="kpiLabel"]')].map((label) => {
    let box = label; while (box && !box.querySelector('[class*="kpiValue"]')) box = box.parentElement;
    return [label.textContent.trim(), box?.querySelector('[class*="kpiValue"]')?.textContent?.trim() ?? null];
  })));
}
const waitKpi = (expected) => until(async () => { const got = await kpiMap(); return Object.entries(expected).every(([k, v]) => got[k] === v) ? got : false; }, "KPIs " + JSON.stringify(expected));
async function panelInfo(title) {
  return page.evaluate((wanted) => {
    const h = [...document.querySelectorAll('main h3, main [class*="panelTitle"]')].find((e) => e.textContent.trim() === wanted);
    if (!h) return null;
    const p = h.tagName === "H3" ? h.parentElement : h.parentElement.parentElement;
    return { text: p.innerText.trim(), html: p.innerHTML.slice(0, 4000) };
  }, title);
}

async function exercise() {
  await page.goto(origin + "/login");
  await page.locator("#login-email").fill("opt793-admin@example.invalid");
  await page.locator("#login-password").fill("opt793-fixture-pass");
  await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/sign-in/email"), page.locator('form button[type="submit"]:visible').first().click()]);
  await page.waitForURL((url) => url.origin === origin && url.pathname === "/");
  await page.waitForLoadState("networkidle");
  await page.goto(origin + "/dashboard");
  await page.locator("main[id]").waitFor(); await page.waitForLoadState("networkidle");
  assert.equal(new URL(page.url()).pathname, "/dashboard"); ok("real Better Auth admin login");

  // API truth: independent expected values computed from the synthetic fixture.
  const stats = await api("/api/stats?days=7&k=0");
  if (process.env.OPT793_DUMP) process.stdout.write("DUMP visitorChart=" + JSON.stringify(stats.visitorChart) + "\\n");
  assert.deepEqual({ totalUsers: stats.totalUsers, activeUsers: stats.activeUsers, activeSessions: stats.activeSessions, monthlyRevenue: stats.monthlyRevenue, totalPageViews7d: stats.totalPageViews7d },
    { totalUsers: 8, activeUsers: expectedActiveUsers(7), activeSessions: 2, monthlyRevenue: expectedRevenue(7).cents / 100, totalPageViews7d: 9 });
  assert.deepEqual(stats.deviceData.map(({ device, count, value }) => ({ device, count, value })), [
    { device: "Desktop", count: 2, value: 33 }, { device: "Mobile", count: 3, value: 50 }, { device: "Tablet", count: 1, value: 17 },
  ]);
  assert.equal(stats.monthlyRevenue, 198.45);
  assert.deepEqual(stats.visitorChart, expectedVisitorChart());
  assert.deepEqual(stats.recentActivity.slice(0, 6).map((a) => a.user), ["QA Target", "QA Basic", "QA Pro", "QA Monthly", "QA Free One", "QA Free Two"]);
  ok("GET /api/stats exact synthetic users, live sessions, devices, views, gross revenue");

  const sessions = await api("/api/analytics/sessions?days=7&k=0");
  assert.deepEqual(sessions, { totalCalculations: 15, activeSessions: 2, bounceRate: 67, conversionRate: 50, avgSessionDuration: 120,
    formulas: [{ name: "geo_circle", count: 5 }, { name: "pyth_c", count: 4 }, { name: "trig_sin", count: 3 }, { name: "deriv_power", count: 2 }, { name: "biz_compound_interest", count: 1 }],
    plans: [{ name: "free", value: 3 }, { name: "basic", value: 1 }, { name: "enterprise", value: 1 }, { name: "lifetime", value: 1 }, { name: "monthly", value: 1 }, { name: "pro", value: 1 }] });
  ok("GET /api/analytics/sessions exact rates, formula counts, plan distribution");
  const funnel = await api("/api/analytics/funnel?days=7&k=0");
  assert.deepEqual(funnel, [{ stage: "Visit", count: 9, percentage: 100 }, { stage: "Engaged", count: 4, percentage: 44 }, { stage: "Calculated", count: 3, percentage: 33 }, { stage: "Returned", count: 2, percentage: 22 }]);
  ok("GET /api/analytics/funnel exact four stages");
  const traffic = await api("/api/analytics/traffic?days=7&k=0");
  assert.deepEqual(traffic, { topPages: [{ path: "/", views: 3 }, { path: "/formulas", views: 3 }, { path: "/pricing", views: 2 }, { path: "/about", views: 1 }],
    geography: [{ country: "Thailand", views: 5, percentage: 56 }, { country: "Japan", views: 3, percentage: 33 }, { country: "unknown", views: 1, percentage: 11 }],
    referrals: [{ source: "unknown", views: 4 }, { source: "www.bing.com", views: 3 }, { source: "www.google.com", views: 2 }], totalViews: 9 });
  ok("GET /api/analytics/traffic exact pages, geography, referrals, total");
  for (const days of [7, 30, 90]) {
    const revenue = await api("/api/finance/revenue?days=" + days + "&k=0");
    const expected = expectedRevenue(days);
    assert.equal(revenue.revenue, expected.cents / 100, "gross " + days);
    assert.equal(revenue.arpu, expected.cents / 100 / 8, "arpu " + days);
    assert.equal(revenue.refunds, expectedRefunds(days), "refunds " + days);
    assert.deepEqual(revenue.monthlyRevenue, expected.months, "months " + days);
  }
  ok("GET /api/finance/revenue 7/30/90d gross, ARPU, processed refunds, monthly buckets");

  // Overview DOM values.
  const overviewKpi = { "Active Users": "3", "Total Users": "8", "Conversion Rate": "50%", "Bounce Rate": "67%" };
  assert.deepEqual(await waitKpi(overviewKpi), overviewKpi);
  const legend = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('main [class*="legendItem"]')].map((item) => [item.querySelector('[class*="legendLabel"]').textContent.trim(), item.querySelector('[class*="legendValue"]').textContent.trim()])));
  assert.deepEqual(legend, { Desktop: "2", Mobile: "3", Tablet: "1" });
  const health = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('main [class*="healthItemLabel"]')].map((label) => [label.textContent.trim(), label.previousElementSibling?.textContent?.trim()])));
  assert.equal(health["Active Sessions"], "2"); assert.equal(health["Gross payments (selected range)"], "$198.45"); assert.match(health["Server Time"], /\d/);
  ok("Overview DOM KPIs 3/8/50%/67%, Device legend 2/3/1, System Health 2 and $198.45");
  const top = await page.evaluate(() => { const h = [...document.querySelectorAll("main h3")].find((e) => e.textContent.trim() === "Top Pages"); const p = h.closest('[class*="panel"]'); return [...p.querySelectorAll("tbody tr")].map((r) => [...r.cells].map((c) => c.textContent.trim())); });
  assert.deepEqual(top, [["/", "3"], ["/formulas", "3"], ["/pricing", "2"], ["/about", "1"]]);
  const funnelDom = await page.evaluate(() => { const h = [...document.querySelectorAll("main h3")].find((e) => e.textContent.trim() === "Conversion Funnel"); const p = h.closest('[class*="panel"]'); return [...p.querySelectorAll('[class*="funnelStageRow"]')].map((r) => ({ label: r.querySelector('[class*="funnelStageLabel"]').textContent.trim(), count: r.querySelector('[class*="funnelStageCount"]').textContent.trim(), pct: r.querySelector('[class*="funnelStagePct"]').textContent.trim(), width: r.querySelector('[class*="funnelBarFill"]').style.width })); });
  assert.deepEqual(funnelDom, [{ label: "Visit", count: "9", pct: "100%", width: "100%" }, { label: "Engaged", count: "4", pct: "44%", width: "44.4444%" }, { label: "Calculated", count: "3", pct: "33%", width: "33.3333%" }, { label: "Returned", count: "2", pct: "22%", width: "22.2222%" }]);
  ok("Overview DOM Top Pages and Conversion Funnel counts, percentages, bar widths");
  const revenuePanel = page.locator('main [class*="chartPanel"]').filter({ hasText: "Gross payments (selected range)" });
  await revenuePanel.locator(".recharts-bar-rectangle").first().hover();
  const revenueTip = await until(async () => { const wrapper = revenuePanel.locator(".recharts-tooltip-wrapper"); if ((await wrapper.evaluate((e) => getComputedStyle(e).visibility)) !== "visible") return false; const text = (await wrapper.innerText()).trim(); return text.includes("$") ? text : false; }, "RevenueChart tooltip");
  const trafficPanel = page.locator('main [class*="chartPanel"]').filter({ hasText: "Website Traffic" });
  const plot = await trafficPanel.locator(".recharts-wrapper").boundingBox();
  const latestPoint = expectedVisitorChart().at(-1);
  await page.mouse.move(plot.x + plot.width * 0.99, plot.y + plot.height * 0.3);
  const trafficTip = await until(async () => { const wrapper = trafficPanel.locator(".recharts-tooltip-wrapper"); if ((await wrapper.evaluate((e) => getComputedStyle(e).visibility)) !== "visible") return false; const text = (await wrapper.innerText()).trim(); return text.includes("views : " + latestPoint.views) && text.includes(latestPoint.date.slice(5)) ? text : false; }, "TrafficAreaChart tooltip");
  assert.equal(revenueTip, month(1) + "\n\nRevenue : $198.45");
  assert.equal(trafficTip, latestPoint.date.slice(5) + "\n\nviews : " + latestPoint.views);
  ok("Chart hover tooltips: RevenueChart $198.45 for " + month(1) + "; TrafficAreaChart " + latestPoint.views + " views for " + latestPoint.date.slice(5) + " (local day)");
  if (process.env.OPT793_DUMP) { process.stdout.write("DUMP traffic=" + JSON.stringify(await panelInfo("Website Traffic")) + "\nDUMP revenue=" + JSON.stringify(await panelInfo("Gross payments (selected range)")) + "\n"); }

  await openTab("Analytics", "analytics");
  // Sessions API prefetch already done; wait until formula cells exist.
  const cells = await until(async () => { const list = await page.evaluate(() => [...document.querySelectorAll('main [class*="heatmapCell"]')].map((e) => ({ title: e.title, count: e.querySelector('[class*="heatmapCount"]')?.textContent.trim(), intensity: e.style.getPropertyValue("--cell-intensity") }))); return list.length === 5 ? list : false; }, "heatmap populated");
  assert.deepEqual(cells, [{ title: "geo_circle: 5", count: "5", intensity: "100" }, { title: "pyth_c: 4", count: "4", intensity: "80" }, { title: "trig_sin: 3", count: "3", intensity: "60" }, { title: "deriv_power: 2", count: "2", intensity: "40" }, { title: "biz_compound_interest: 1", count: "1", intensity: "20" }]);
  ok("Analytics DOM Formula Heatmap five ordered cells with exact counts and intensities");
  const geo = await page.evaluate(() => { const h = [...document.querySelectorAll('main h3, main [class*="panelTitle"]')].find((e) => e.textContent.trim() === "Geography"); const p = h.parentElement.parentElement; return [...p.querySelectorAll('[class*="countryRow"]')].map((r) => ({ name: r.querySelector('[class*="countryHeading"] span').textContent.trim(), value: r.querySelector('[class*="countryValue"]').textContent.trim(), width: r.querySelector('[class*="countryFill"]').style.width })); });
  assert.deepEqual(geo, [{ name: "Thailand", value: "5", width: "100%" }, { name: "Japan", value: "3", width: "60%" }, { name: "unknown", value: "1", width: "20%" }]);
  const analyticsDevices = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('main [class*="legendItem"]')].map((item) => [item.querySelector('[class*="legendLabel"]').textContent.trim(), item.querySelector('[class*="legendValue"]').textContent.trim()])));
  assert.deepEqual(analyticsDevices, { Desktop: "2", Mobile: "3", Tablet: "1" });
  ok("Analytics DOM Geography counts/bar widths and shared Devices/Traffic/Funnel widgets");

  await openTab("Finance", "finance");
  const finance7 = { "Gross payments (selected range)": "$198.45", "ARPU": "$24.81", "Churn": "—", "Refunds": "1" };
  assert.deepEqual(await waitKpi(finance7), finance7);
  await until(async () => (await page.locator('main [class*="recharts-pie-sector"]').count()) > 0, "Plan Breakdown slices");
  const financeInfo = await panelInfo("Plan Breakdown");
  assert.ok(financeInfo && /Plan Breakdown/.test(financeInfo.text), "Plan Breakdown panel rendered");
  const planLegend = () => page.evaluate(() => [...document.querySelectorAll('main [class*="legendItem"]')].map((item) => [item.querySelector('[class*="legendLabel"]').textContent.trim(), item.querySelector('[class*="legendValue"]').textContent.trim()]));
  assert.deepEqual(await planLegend(), [["free", "3"], ["basic", "1"], ["enterprise", "1"], ["lifetime", "1"], ["monthly", "1"], ["pro", "1"]]);
  ok("Plan Breakdown DOM six visible plan counts (free 3, others 1)");
  await page.locator('header button').filter({ hasText: "30 days" }).click();
  const finance30 = { "Gross payments (selected range)": "$348.45", "ARPU": "$43.56", "Churn": "—", "Refunds": "2" };
  assert.deepEqual(await waitKpi(finance30), finance30);
  await page.locator('header button').filter({ hasText: "90 days" }).click();
  const finance90 = { "Gross payments (selected range)": "$548.45", "ARPU": "$68.56", "Churn": "—", "Refunds": "3" };
  assert.deepEqual(await waitKpi(finance90), finance90);
  ok("Finance DOM gross/ARPU/refunds across 7/30/90d match independent cents math; unsupported churn remains dash");
  await page.locator('header button').filter({ hasText: "7 days" }).click(); await waitKpi(finance7);

  // Admin edits through the actual UI.
  await openTab("Users", "users");
  const row = () => page.locator("main tbody tr").filter({ hasText: "opt793-target@example.invalid" }).first();
  await until(async () => (await row().count()) === 1, "target user row");
  const dialog = () => page.locator('dialog[role="dialog"][open]');
  await row().getByRole("button", { name: "Change plan", exact: true }).click();
  await dialog().locator("select").selectOption("pro");
  let [reply] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/users/" + targetId + "/plan" && r.request().method() === "POST"), dialog().getByRole("button", { name: "Change Plan", exact: true }).click()]);
  assert.equal(reply.status(), 200);
  await page.getByText("User plan changed successfully.", { exact: true }).first().waitFor();
  await until(async () => (await row().innerText()).includes("pro"), "row plan pro");
  assert.equal(await db("SELECT plan FROM users WHERE id='" + targetId + "'"), "pro");
  assert.equal(await db("SELECT plan||'|'||amount_monthly||'|'||status FROM subscriptions WHERE user_id='" + targetId + "' AND status='active'"), "pro|1200|active");
  assert.equal(await db("SELECT action||'|'||target_id||'|'||(metadata->>'plan') FROM admin_audit_log WHERE action='change_plan'"), "change_plan|" + targetId + "|pro");
  const afterPlan = await api("/api/analytics/sessions?days=7&k=0");
  assert.deepEqual(afterPlan.plans, [{ name: "free", value: 2 }, { name: "pro", value: 2 }, { name: "basic", value: 1 }, { name: "enterprise", value: 1 }, { name: "lifetime", value: 1 }, { name: "monthly", value: 1 }]);
  ok("Admin UI change plan -> users.plan=pro, active subscription pro/1200, audit, Plan Breakdown 2 free/2 pro");

  await row().getByRole("button", { name: "Ban user", exact: true }).click();
  await dialog().locator("textarea").fill("Synthetic QA ban reason");
  [reply] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/users/" + targetId + "/ban" && r.request().method() === "POST"), dialog().getByRole("button", { name: "Ban User", exact: true }).click()]);
  assert.equal(reply.status(), 200);
  await page.getByText("User banned successfully.", { exact: true }).first().waitFor();
  await until(async () => (await row().innerText()).includes("Banned"), "row banned");
  assert.equal(await db("SELECT is_banned::text||'|'||coalesce(banned_reason,'') FROM users WHERE id='" + targetId + "'"), "true|Synthetic QA ban reason");
  assert.equal(await db("SELECT count(*) FROM user_session_revocations WHERE user_id='" + targetId + "'"), "1");
  assert.equal(await db("SELECT count(*) FROM admin_audit_log WHERE action='ban_user' AND target_id='" + targetId + "'"), "1");
  ok("Admin UI ban -> is_banned/reason persisted, session revocation recorded, audit, row Banned");

  await row().getByRole("button", { name: "Unban user", exact: true }).click();
  [reply] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/users/" + targetId + "/unban" && r.request().method() === "POST"), dialog().getByRole("button", { name: "Unban User", exact: true }).click()]);
  assert.equal(reply.status(), 200);
  await page.getByText("User unbanned successfully.", { exact: true }).first().waitFor();
  await until(async () => (await row().innerText()).includes("Active"), "row active");
  assert.equal(await db("SELECT is_banned::text||'|'||coalesce(banned_reason,'missing')||'|'||case when banned_at is null then 'null' else 'set' end FROM users WHERE id='" + targetId + "'"), "false|missing|null");
  assert.equal(await db("SELECT count(*) FROM user_session_revocations WHERE user_id='" + targetId + "'"), "0");
  assert.equal(await db("SELECT count(*) FROM admin_audit_log WHERE action='unban_user' AND target_id='" + targetId + "'"), "1");
  ok("Admin UI unban (bodyless POST) -> flags cleared, revocation removed, audit, row Active");

  await row().getByRole("button", { name: "Send message", exact: true }).click();
  await dialog().locator("textarea").fill("Synthetic QA message 0793");
  [reply] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/users/" + targetId + "/message" && r.request().method() === "POST"), dialog().getByRole("button", { name: "Send Message", exact: true }).click()]);
  assert.equal(reply.status(), 200);
  await page.getByText("Message sent successfully.", { exact: true }).first().waitFor();
  assert.equal(await db("SELECT content||'|'||sent_by FROM admin_messages WHERE user_id='" + targetId + "'"), "Synthetic QA message 0793|" + adminId);
  assert.equal(await db("SELECT count(*) FROM admin_audit_log WHERE action='admin_message' AND target_id='" + targetId + "'"), "1");
  ok("Admin UI send message -> admin_messages content/sent_by persisted and audit");

  await openTab("Settings", "settings");
  await until(async () => (await page.inputValue("#general-site-name")) === "Premium Math Calculator", "settings loaded");
  await page.locator("#general-site-name").fill("QA Synthetic Calculator");
  await page.locator("#general-description").fill("Synthetic QA description");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await page.getByText("Settings saved successfully.", { exact: true }).first().waitFor();
  assert.equal(await db("SELECT string_agg(key||'='||value,'|' ORDER BY key) FROM site_settings WHERE key IN ('site_name','description')"), "description=Synthetic QA description|site_name=QA Synthetic Calculator");
  assert.equal(await db("SELECT count(*) FROM admin_audit_log WHERE action='update_setting'"), "2");
  const saved = await api("/api/settings");
  assert.equal(saved.site_name, "QA Synthetic Calculator"); assert.equal(saved.description, "Synthetic QA description");
  ok("Admin UI save general settings -> both rows and audit persisted, API reread matches");

  [reply] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/settings/webhooks" && r.request().method() === "GET"), page.locator('main button[class*="settingsTab"]').filter({ hasText: "Webhooks" }).click()]);
  assert.equal(reply.status(), 200);
  const webhookUrl = "https://discord.com/api/webhooks/079300000000/opt793-fixture-token-not-real";
  const form = page.locator("main form");
  await form.locator("input").nth(0).fill("QA Synthetic Webhook");
  await form.locator("input").nth(1).fill(webhookUrl);
  await form.locator("select").selectOption("custom");
  [reply] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname === "/api/settings/webhooks" && r.request().method() === "POST"), form.getByRole("button", { name: "Add Webhook", exact: true }).click()]);
  assert.equal(reply.status(), 200);
  const created = (await reply.json()).data;
  assert.ok(!created.url.includes("fixture-token-not-real"), "response masks webhook token");
  await page.getByText("Webhook added successfully.", { exact: true }).first().waitFor();
  assert.equal(await db("SELECT name||'|'||event_type||'|'||status||'|'||url FROM discord_webhooks WHERE name='QA Synthetic Webhook'"), "QA Synthetic Webhook|custom|active|" + webhookUrl);
  let mainText = await page.locator("main[id]").innerText();
  assert.ok(!mainText.includes("fixture-token-not-real"), "DOM does not expose webhook token"); assert.ok(mainText.includes("••••••••"), "masked webhook visible");
  const webhookRow = page.locator("main tbody tr").filter({ hasText: "https://discord.com/api/webhooks/079300000000/" });
  [reply] = await Promise.all([page.waitForResponse((r) => new URL(r.url()).pathname.startsWith("/api/settings/webhooks/") && r.request().method() === "DELETE"), webhookRow.getByRole("button", { name: "Delete", exact: true }).click()]);
  assert.equal(reply.status(), 200);
  await page.getByText("Webhook deleted successfully.", { exact: true }).first().waitFor();
  await until(async () => (await page.locator("main tbody tr").filter({ hasText: "https://discord.com/api/webhooks/079300000000/" }).count()) === 0, "webhook row removed");
  assert.equal(await db("SELECT count(*) FROM discord_webhooks"), "0");
  assert.equal(await db("SELECT count(*) FROM admin_audit_log WHERE action='create_webhook'"), "1"); assert.equal(await db("SELECT count(*) FROM admin_audit_log WHERE action='delete_webhook'"), "1");
  ok("Admin UI webhook create/delete -> raw URL only in DB, masked DOM/API, audit");

  await openTab("Finance", "finance");
  await waitKpi(finance7);
  await until(async () => (await page.locator('main [class*="recharts-pie-sector"]').count()) > 0, "Plan Breakdown slices after edit");
  const planInfo = await panelInfo("Plan Breakdown");
  assert.ok(planInfo && planInfo.text.includes("Plan Breakdown"), "Plan Breakdown still rendered after admin plan edit");
  assert.deepEqual(await planLegend(), [["free", "2"], ["pro", "2"], ["basic", "1"], ["enterprise", "1"], ["lifetime", "1"], ["monthly", "1"]]);
  assert.equal(await db("SELECT plan FROM users WHERE id='" + targetId + "'"), "pro");
  assert.deepEqual(failures, []);
  ok("Finance reread after Admin edits: plan pro persisted, no browser HTTP errors");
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
  const conn = ["-h", "127.0.0.1", "-p", pgPort, "-U", "trial", "-XAtq", "-v", "ON_ERROR_STOP=1"];
  assert.equal(resolve(pg(...conn, "-d", "postgres", "-c", "SHOW data_directory")), resolve(cluster));
  pg(...conn, "-d", "postgres", "-c", "CREATE DATABASE opt075_test");
  pg(...conn, "-d", "opt075_test", "-f", "tests/bootstrap.sql");
  const synthetic = join(root, "qa", "opt793", "synthetic.sql");
  if (mode === "upgrade") pg(...conn, "-d", "opt075_test", "-f", synthetic);
  for (const name of ["019_discord_webhook_name.sql", "020_stripe_event_leases.sql", "021_atomic_stripe.sql", "022_payment_cutover.sql", "023_site_settings_updated_by.sql", "023_site_settings_updated_by.sql", "024_admin_mutation_atomicity.sql", "025_service_role_grants.sql"]) {
    pg(...conn, "-d", "opt075_test", "-f", join(root, "supabase", "migrations", name));
  }
  if (mode === "fresh") pg(...conn, "-d", "opt075_test", "-f", synthetic);
  pg(...conn, "-d", "opt075_test", "-c", "CREATE ROLE opt076 LOGIN PASSWORD '" + qaPassword + "' NOINHERIT; GRANT anon, service_role TO opt076; GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role; GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role; GRANT USAGE ON SCHEMA public TO service_role;");
  assert.equal(db("SELECT count(*) FROM public.users"), "8");
  assert.equal(db("SELECT count(*) FROM public.payments"), "9");
  assert.equal(db("SELECT count(*) FROM public.refunds"), "6");
  ok("disposable PG17 + migrations 001-025 (" + mode + ") + 023 replay + synthetic rows");

  const restBase = "http://127.0.0.1:" + restPort;
  rest = spawn(postgrestBin, [], { cwd: work, windowsHide: true, stdio: ["ignore", "ignore", "pipe"], env: { ...baseEnv, PATH: bin + ";" + process.env.PATH, PGRST_SERVER_HOST: "127.0.0.1", PGRST_SERVER_PORT: restPort, PGRST_DB_URI: "postgres://opt076:" + qaPassword + "@127.0.0.1:" + pgPort + "/opt075_test", PGRST_DB_ANON_ROLE: "anon", PGRST_DB_SCHEMAS: "public", PGRST_DB_CONFIG: "false", PGRST_JWT_SECRET: secret, PGRST_DB_POOL: "4", PGRST_LOG_LEVEL: "error" } });
  rest.stderr.on("data", (chunk) => { restLog = (restLog + chunk.toString()).slice(-12000); });
  await once(rest, "spawn");
  await until(async () => { if (rest.exitCode !== null) throw new Error("PostgREST exited: " + restLog); const r = await fetch(restBase + "/", { redirect: "error", signal: AbortSignal.timeout(1500) }); await r.body?.cancel(); return r.ok && (r.headers.get("server") || "").toLowerCase().includes("postgrest"); }, "PostgREST ready", 15000);
  ok("PostgREST 16.8 ready");

  appServer = createServer((req, res) => dispatch ? dispatch(req, res) : (res.writeHead(503), res.end()));
  gatewayServer = createServer((incoming, outgoing) => {
    if (incoming.url?.startsWith("/rest/v1/")) {
      if (incoming.url.startsWith("/rest/v1/rpc/")) {
        const name = incoming.url.slice(13).split("?")[0];
        rpcCalls.set(name, (rpcCalls.get(name) || 0) + 1);
      }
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
  globalThis.origin = origin;
  Object.assign(process.env, { BETTER_AUTH_URL: origin, NEXT_PUBLIC_APP_URL: origin, BETTER_AUTH_TELEMETRY: "0", BETTER_AUTH_SECRET: randomBytes(32).toString("hex"), SUPABASE_URL: provider, SUPABASE_SERVICE_ROLE_KEY: serviceToken("service_role", 3600), NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production", P52_REPORTING_RPC: p52, P53_ADMIN_STATE_RPC: p53 });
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
  process.stdout.write("Chromium " + browser.version() + "\n");
  process.stdout.write("Mode " + mode + " P52_REPORTING_RPC=" + p52 + " P53_ADMIN_STATE_RPC=" + p53 + "\n");
  await exercise();
  const called = (name) => (rpcCalls.get(name) || 0) > 0;
  for (const name of ["p52_dashboard_counts", "p52_payment_months", "p52_finance"]) assert.equal(called(name), p52 === "true", "RPC path " + name);
  assert.equal(called("p53_admin_state"), p53 === "true", "RPC path p53_admin_state");
  process.stdout.write("RPC paths " + JSON.stringify(Object.fromEntries(rpcCalls)) + "\n");
  process.stdout.write("PASS " + passed + " synthetic dashboard + Admin checks\n");
} catch (error) {
  process.stderr.write("FAILED " + error.stack + "\n" + (restLog ? "postgrest=" + restLog.slice(-1200) + "\n" : ""));
  if (page) { try { const text = await page.locator("body").innerText({ timeout: 1000 }); process.stderr.write("PAGE " + page.url() + "\n" + text.slice(0, 2800) + "\n"); } catch {} }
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
