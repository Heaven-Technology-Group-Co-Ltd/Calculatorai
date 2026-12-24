// OPT-07.9.7 admin mutation atomicity fault-injection E2E. Disposable loopback PG17/PostgREST/Chromium only.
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
const qaFolder = join(root, "supabase", "opt075-qa");
const bin = process.env.PGBIN || "C:\\Program Files\\PostgreSQL\\17\\bin";
const tool = (name) => join(bin, process.platform === "win32" ? name + ".exe" : name);
const runtimeRoot = process.env.OPT793_RUNTIME || join(tmpdir(), "opt793-runtime");
const postgrestBin = process.env.POSTGREST_BIN || join(runtimeRoot, "postgrest.exe");
const chrome = process.env.OPT079_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.OPT079_PLAYWRIGHT || join(runtimeRoot, "node_modules", "playwright-core"));
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|SYSTEMROOT|TEMP|TMP|HOME|WINDIR)$/i.test(key)));
const work = mkdtempSync(join(tmpdir(), "opt797-"));
const cluster = join(work, "db");
const password = randomBytes(24).toString("hex");
const secret = randomBytes(48).toString("hex");
const qaPassword = randomBytes(24).toString("hex");
const targetId = "07930000-0000-4000-8000-000000000002";
const targetEmail = "opt793-target@example.invalid";
const targetPath = "/api/users/" + targetId;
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
async function until(check, label, timeout = 9000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { last = await check(); if (last) return last; } catch (error) { last = error; } await delay(100); }
  throw new Error("Timed out: " + label + " last=" + String(last));
}
function serviceToken(role, seconds) {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const h = enc({ alg: "HS256", typ: "JWT" }); const p = enc({ role, exp: Math.floor(Date.now() / 1000) + seconds });
  return [h, p, createHmac("sha256", secret).update(h + "." + p).digest("base64url")].join(".");
}

// Injected failure fires on the admin_audit_log insert, after every table write of the RPC has run.
const FAULT_ON = "CREATE OR REPLACE FUNCTION public.qa797_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'qa797 synthetic audit failure'; END$$;" +
  " DROP TRIGGER IF EXISTS qa797_fail_audit ON public.admin_audit_log;" +
  " CREATE TRIGGER qa797_fail_audit BEFORE INSERT ON public.admin_audit_log FOR EACH ROW EXECUTE FUNCTION public.qa797_fail_audit();";
const FAULT_OFF = "DROP TRIGGER IF EXISTS qa797_fail_audit ON public.admin_audit_log; DROP FUNCTION IF EXISTS public.qa797_fail_audit();";

function snapshot() {
  return db(`SELECT jsonb_build_object(
    'user', (SELECT jsonb_build_object('is_banned', is_banned, 'banned_at', banned_at, 'banned_reason', banned_reason, 'plan', plan) FROM public.users WHERE id='${targetId}'),
    'sessions', (SELECT count(*) FROM public.ba_sessions WHERE user_id='${targetId}'),
    'revocations', (SELECT count(*) FROM public.user_session_revocations WHERE user_id='${targetId}'),
    'subscriptions', (SELECT coalesce(jsonb_agg(jsonb_build_object('plan', plan, 'amount_monthly', amount_monthly, 'status', status) ORDER BY created_at), '[]'::jsonb) FROM public.subscriptions WHERE user_id='${targetId}'),
    'settings', (SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb) FROM public.site_settings WHERE key IN ('site_name', 'description', 'maintenance_mode')),
    'audit', (SELECT count(*) FROM public.admin_audit_log))`);
}
const auditCount = (action) => db(`SELECT count(*) FROM public.admin_audit_log WHERE action='${action}'`);
const DESCRIPTION_SEED = "Synthetic 0797 baseline description";

async function rpcAs(role, fn, args) {
  const token = serviceToken(role, 600);
  const r = await fetch(globalThis.restBase + "/rpc/" + fn, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(args) });
  return { status: r.status, body: await r.json() };
}

const RPC_ARGS = {
  admin_ban_user: { p_admin_id: "qa797", p_target: targetId, p_reason: "qa797" },
  admin_unban_user: { p_admin_id: "qa797", p_target: targetId },
  admin_change_plan: { p_admin_id: "qa797", p_target: targetId, p_plan: "pro", p_amount_monthly: 1200 },
  admin_save_settings: { p_admin_id: "qa797", p_entries: [{ key: "site_name", value: "QA 0797 Forbidden" }] },
};

async function api(path) {
  const res = await page.evaluate(async (url) => { const r = await fetch(url, { cache: "no-store" }); return { status: r.status, body: await r.json() }; }, path);
  assert.equal(res.status, 200, path); assert.equal(res.body.success, true, path); return res.body.data;
}
async function openTab(label, tab) {
  await page.locator('aside button[class*="navItem"]').filter({ hasText: label }).click();
  await page.waitForURL(origin + "/dashboard/" + tab); await page.waitForLoadState("networkidle"); await page.locator("main[id]").waitFor();
}
const row = () => page.locator("main tbody tr").filter({ hasText: targetEmail }).first();
const dialog = () => page.locator('dialog[role="dialog"][open]');

async function postAndCapture(path, click, status) {
  const [reply] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === "POST"),
    click(),
  ]);
  assert.equal(reply.status(), status, path + " status");
  return { status: reply.status(), body: await reply.json() };
}
async function dialogFailure(path, click, expectedAlert) {
  const before = snapshot();
  const reply = await postAndCapture(path, click, 500);
  assert.deepEqual({ success: reply.body.success, code: reply.body.code, error: reply.body.error }, { success: false, code: "INTERNAL_ERROR", error: "Internal server error" });
  await until(async () => (await dialog().locator('[role="alert"]').innerText().catch(() => "")).trim() === expectedAlert, "dialog alert " + expectedAlert);
  const after = snapshot();
  assert.equal(after, before, "rollback left DB unchanged for " + path);
  await dialog().getByRole("button", { name: "Cancel", exact: true }).click();
  await until(async () => (await dialog().count()) === 0, "dialog closed");
  return before;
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
  ok("real Better Auth admin login");

  // Negative path: anon and authenticated roles cannot execute any of the four RPCs.
  const negativeBaseline = snapshot();
  for (const role of ["anon", "authenticated"]) {
    for (const fn of Object.keys(RPC_ARGS)) {
      const denied = await rpcAs(role, fn, RPC_ARGS[fn]);
      assert.ok([401, 403].includes(denied.status), role + " " + fn + " status " + denied.status + " " + JSON.stringify(denied.body));
      assert.equal(denied.body.code, "42501", role + " " + fn + " code " + JSON.stringify(denied.body));
      assert.match(denied.body.message, /permission denied for function/, role + " " + fn + " message " + JSON.stringify(denied.body));
    }
  }
  assert.equal(snapshot(), negativeBaseline, "denied RPC calls left DB unchanged");
  ok("negative: anon + authenticated denied (42501) on all four RPCs, no DB change");

  const invalidDirect = await rpcAs("service_role", "admin_change_plan", { p_admin_id: "qa797", p_target: targetId, p_plan: "platinum", p_amount_monthly: 500 });
  assert.equal(invalidDirect.status, 400);
  assert.equal(invalidDirect.body.code, "22023");
  assert.match(invalidDirect.body.message, /Invalid plan/);
  const invalidRoute = await page.evaluate(async (id) => {
    const r = await fetch("/api/users/" + id + "/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan: "platinum" }) });
    return { status: r.status, body: await r.json() };
  }, targetId);
  assert.equal(invalidRoute.status, 422);
  assert.equal(invalidRoute.body.success, false);
  assert.equal(snapshot(), negativeBaseline, "invalid plan left DB unchanged");
  assert.equal(await auditCount("change_plan"), "0");
  ok("negative: invalid plan rejected 422 by route and 22023 by RPC, no user/subscription/audit write");

  await openTab("Users", "users");
  await until(async () => (await row().count()) === 1, "target user row");
  const baseline = snapshot();
  assert.match(baseline, /"plan": "free"/);

  // change_plan: UPDATE users + subscriptions already ran when the audit insert fails.
  db(FAULT_ON);
  const planFault = snapshot();
  await row().getByRole("button", { name: "Change plan", exact: true }).click();
  await dialog().locator("select").selectOption("pro");
  const planBefore = await dialogFailure(targetPath + "/plan", () => dialog().getByRole("button", { name: "Change Plan", exact: true }).click(), "Failed to change plan. Please try again.");
  assert.equal(planBefore, planFault);
  assert.match(planFault, /"plan": "free"/); assert.match(planFault, /"subscriptions": \[\]/); assert.equal(await auditCount("change_plan"), "0");
  ok("UI plan fault -> 500 alert, users.plan free + no subscription + no audit after rollback");
  db(FAULT_OFF);
  await row().getByRole("button", { name: "Change plan", exact: true }).click();
  await dialog().locator("select").selectOption("pro");
  let reply = await postAndCapture(targetPath + "/plan", () => dialog().getByRole("button", { name: "Change Plan", exact: true }).click(), 200);
  assert.equal(reply.body.data.plan, "pro");
  await page.getByText("User plan changed successfully.", { exact: true }).first().waitFor();
  await until(async () => (await row().innerText()).includes("pro"), "row plan pro");
  assert.equal(await db(`SELECT plan FROM public.users WHERE id='${targetId}'`), "pro");
  assert.equal(await db(`SELECT plan||'|'||amount_monthly||'|'||status FROM public.subscriptions WHERE user_id='${targetId}' AND status='active'`), "pro|1200|active");
  assert.equal(auditCount("change_plan"), "1");
  ok("UI plan retry without fault -> pro committed, subscription 1200, one audit row");

  // ban: UPDATE users + session cleanup ran when the audit insert fails.
  db(FAULT_ON);
  const banFault = snapshot();
  await row().getByRole("button", { name: "Ban user", exact: true }).click();
  await dialog().locator("textarea").fill("Synthetic 0797 ban reason");
  await dialogFailure(targetPath + "/ban", () => dialog().getByRole("button", { name: "Ban User", exact: true }).click(), "Failed to ban user.");
  assert.match(banFault, /"is_banned": false/); assert.match(banFault, /"revocations": 0/); assert.equal(await auditCount("ban_user"), "0");
  ok("UI ban fault -> 500 alert, users.is_banned false + no revocation + no audit after rollback");
  db(FAULT_OFF);
  await row().getByRole("button", { name: "Ban user", exact: true }).click();
  await dialog().locator("textarea").fill("Synthetic 0797 ban reason");
  reply = await postAndCapture(targetPath + "/ban", () => dialog().getByRole("button", { name: "Ban User", exact: true }).click(), 200);
  assert.equal(reply.body.data.is_banned, true);
  await page.getByText("User banned successfully.", { exact: true }).first().waitFor();
  await until(async () => (await row().innerText()).includes("Banned"), "row banned");
  assert.equal(await db(`SELECT is_banned::text||'|'||coalesce(banned_reason,'') FROM public.users WHERE id='${targetId}'`), "true|Synthetic 0797 ban reason");
  assert.equal(await db(`SELECT count(*) FROM public.user_session_revocations WHERE user_id='${targetId}'`), "1");
  assert.equal(auditCount("ban_user"), "1");
  ok("UI ban retry without fault -> banned, revocation recorded, one audit row");
  // H5: PUT /api/users/[id] must not bypass the atomic ban/plan RPCs.
  const putBypass = await page.evaluate(async (id) => {
    const send = async (body) => {
      const r = await fetch("/api/users/" + id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json() };
    };
    return { plan: await send({ plan: "pro" }), ban: await send({ is_banned: false }) };
  }, targetId);
  for (const attempt of [putBypass.plan, putBypass.ban]) {
    assert.equal(attempt.status, 400, "PUT bypass status " + JSON.stringify(attempt));
    assert.equal(attempt.body.success, false);
  }
  assert.equal(await db(`SELECT is_banned::text||'|'||plan FROM public.users WHERE id='${targetId}'`), "true|pro");
  assert.equal(auditCount("ban_user"), "1");
  ok("H5: PUT with plan/is_banned rejected 400, banned state and plan unchanged, no extra audit");

  // unban: UPDATE users + revocation delete ran when the audit insert fails.
  db(FAULT_ON);
  const unbanFault = snapshot();
  await row().getByRole("button", { name: "Unban user", exact: true }).click();
  await dialogFailure(targetPath + "/unban", () => dialog().getByRole("button", { name: "Unban User", exact: true }).click(), "Failed to unban user.");
  assert.match(unbanFault, /"is_banned": true/); assert.match(unbanFault, /"revocations": 1/); assert.equal(await auditCount("unban_user"), "0");
  ok("UI unban fault -> 500 alert, is_banned/revocation/audit all restored");
  db(FAULT_OFF);
  await row().getByRole("button", { name: "Unban user", exact: true }).click();
  reply = await postAndCapture(targetPath + "/unban", () => dialog().getByRole("button", { name: "Unban User", exact: true }).click(), 200);
  assert.equal(reply.body.data.is_banned, false);
  await page.getByText("User unbanned successfully.", { exact: true }).first().waitFor();
  await until(async () => (await row().innerText()).includes("Active"), "row active");
  assert.equal(await db(`SELECT is_banned::text||'|'||coalesce(banned_reason,'missing')||'|'||case when banned_at is null then 'null' else 'set' end FROM public.users WHERE id='${targetId}'`), "false|missing|null");
  assert.equal(await db(`SELECT count(*) FROM public.user_session_revocations WHERE user_id='${targetId}'`), "0");
  assert.equal(auditCount("unban_user"), "1");
  ok("UI unban retry without fault -> cleared, revocation removed, one audit row");

  // settings: site_settings rows already written when the audit insert fails.
  db(FAULT_ON);
  await openTab("Settings", "settings");
  await until(async () => (await page.inputValue("#general-site-name")) === "Premium Math Calculator", "settings loaded");
  const settingsBefore = await api("/api/settings");
  await page.locator("#general-site-name").fill("QA 0797 Faulted Name");
  await page.locator("#general-description").fill("Synthetic 0797 faulted description");
  const settingsReply = await postAndCapture("/api/settings", () => page.getByRole("button", { name: "Save Changes", exact: true }).click(), 500);
  assert.deepEqual({ success: settingsReply.body.success, code: settingsReply.body.code, error: settingsReply.body.error }, { success: false, code: "INTERNAL_ERROR", error: "Internal server error" });
  const inlineAlert = page.locator('main span[role="alert"]').first();
  await until(async () => (await inlineAlert.innerText().catch(() => "")).trim() === "Internal server error", "settings inline alert");
  assert.equal(await page.getByText("Settings saved successfully.", { exact: true }).count(), 0);
  const settingsAfterFault = await api("/api/settings");
  assert.equal(settingsAfterFault.site_name, "Premium Math Calculator");
  assert.equal(settingsBefore.description, DESCRIPTION_SEED);
  assert.equal(settingsAfterFault.description, DESCRIPTION_SEED);
  assert.equal(settingsAfterFault.maintenance_mode, "false");
  assert.equal(await auditCount("update_setting"), "0");
  assert.equal(await db(`SELECT string_agg(key||'='||value,'|' ORDER BY key) FROM public.site_settings WHERE key IN ('site_name','description')`), "description=" + DESCRIPTION_SEED + "|site_name=Premium Math Calculator");
  ok("UI settings fault -> 500 inline alert, both site_settings rows + audit + maintenance untouched");
  db(FAULT_OFF);
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await page.getByText("Settings saved successfully.", { exact: true }).first().waitFor();
  assert.equal(await db(`SELECT string_agg(key||'='||value,'|' ORDER BY key) FROM public.site_settings WHERE key IN ('site_name','description')`), "description=Synthetic 0797 faulted description|site_name=QA 0797 Faulted Name");
  assert.equal(await auditCount("update_setting"), "2");
  const saved = await api("/api/settings");
  assert.equal(saved.site_name, "QA 0797 Faulted Name"); assert.equal(saved.description, "Synthetic 0797 faulted description");
  ok("UI settings retry without fault -> both rows and two audit rows persisted, API reread matches");

  assert.equal(await db(`SELECT count(*) FROM pg_trigger WHERE tgname='qa797_fail_audit'`), "0");
  assert.deepEqual(failures, []);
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
  for (const name of ["019_discord_webhook_name.sql", "020_stripe_event_leases.sql", "021_atomic_stripe.sql", "022_payment_cutover.sql", "023_site_settings_updated_by.sql", "024_admin_mutation_atomicity.sql", "024_admin_mutation_atomicity.sql", "025_service_role_grants.sql"]) {
    pg(...conn, "-d", "opt075_test", "-f", join(root, "supabase", "migrations", name));
  }
  pg(...conn, "-d", "opt075_test", "-f", join(root, "qa", "opt793", "synthetic.sql"));
  pg(...conn, "-d", "opt075_test", "-c", "INSERT INTO public.site_settings (key, value) VALUES ('description', '" + DESCRIPTION_SEED + "')");
  pg(...conn, "-d", "opt075_test", "-c", "CREATE ROLE opt076 LOGIN PASSWORD '" + qaPassword + "' NOINHERIT; GRANT anon, authenticated, service_role TO opt076; GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role; GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role; GRANT USAGE ON SCHEMA public TO service_role;");
  assert.equal(db("SELECT count(*) FROM public.users"), "8");
  ok("disposable PG17 + migrations 001-025 + 024 replay + synthetic rows");

  const restBase = "http://127.0.0.1:" + restPort;
  globalThis.restBase = restBase;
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
  Object.assign(process.env, { BETTER_AUTH_URL: origin, NEXT_PUBLIC_APP_URL: origin, BETTER_AUTH_TELEMETRY: "0", BETTER_AUTH_SECRET: randomBytes(32).toString("hex"), SUPABASE_URL: provider, SUPABASE_SERVICE_ROLE_KEY: serviceToken("service_role", 3600), NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" });
  delete process.env.P52_REPORTING_RPC; delete process.env.P53_ADMIN_STATE_RPC;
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
  page.on("pageerror", (error) => failures.push("pageerror " + error.name));
  process.stdout.write("Chromium " + browser.version() + "\n");
  await exercise();
  for (const name of ["admin_change_plan", "admin_ban_user", "admin_unban_user", "admin_save_settings"]) {
    assert.equal((rpcCalls.get(name) || 0), 2, "RPC calls " + name);
  }
  process.stdout.write("RPC paths " + JSON.stringify(Object.fromEntries(rpcCalls)) + "\n");
  process.stdout.write("PASS " + passed + " admin atomicity fault-injection checks\n");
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
