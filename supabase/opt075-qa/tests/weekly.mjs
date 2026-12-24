import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

function serviceToken(secret) {
  const encode = claims => Buffer.from(JSON.stringify(claims)).toString("base64url");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const claims = encode({ role: "service_role", exp: Math.floor(Date.now()/1000) + 120 });
  const signature = createHmac("sha256", secret).update(header+"."+claims).digest("base64url");
  return [header,claims,signature].join(".");
}

function runtimeEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|SYSTEMROOT|TEMP|TMP|HOME|WINDIR)$/i.test(key)));
}

function launch(port, httpPort, secret, folder, password) {
  return spawn(process.env.POSTGREST_BIN || "postgrest", [], {
    cwd: folder, windowsHide: true, stdio: ["ignore","ignore","pipe"],
    env: {
      ...runtimeEnvironment(), PGRST_SERVER_HOST: "127.0.0.1", PGRST_SERVER_PORT: String(httpPort),
      PGRST_DB_URI: "postgres://opt076:"+password+"@127.0.0.1:"+port+"/opt075_test",
      PGRST_DB_ANON_ROLE: "anon", PGRST_DB_SCHEMAS: "public", PGRST_DB_CONFIG: "false",
      PGRST_JWT_SECRET: secret, PGRST_DB_POOL: "4", PGRST_LOG_LEVEL: "error",
    },
  });
}

function retryable(failure) {
  return failure.cause?.code === "ECONNREFUSED" || failure.name === "TimeoutError";
}

async function ready(server, origin) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error("PostgREST stopped during startup");
    try {
      const reply = await fetch(origin+"/", { redirect: "error", signal: AbortSignal.timeout(2000) });
      await reply.body?.cancel();
      if (reply.status === 503) {
        await delay(100);
        continue;
      }
      if (!reply.ok || !reply.headers.get("server")?.toLowerCase().includes("postgrest")) {
        throw new Error("Unexpected listener");
      }
      return;
    } catch (failure) {
      if (!retryable(failure)) throw failure;
      await delay(100);
    }
  }
  throw new Error("Local PostgREST startup timed out");
}

export async function verifyWeekly({ query, port, folder, httpPort, password }) {
  const secret = randomBytes(48).toString("hex");
  const origin = "http://127.0.0.1:"+httpPort;
  query("-v","opt075_commit=on","-f","recover.sql");

  query("-c","CREATE ROLE opt076 LOGIN NOINHERIT; GRANT anon, service_role TO opt076;");
  query("-f","tests/weekly.sql");
  query("-c","GRANT SELECT, INSERT, UPDATE ON public.discord_webhooks TO service_role");
  query("-f", "tests/stripe.sql");
  const migration = readFileSync(resolve(folder,"../migrations/021_atomic_stripe.sql"),"utf8");
  query("-c",migration.replace(/COMMIT;\s*$/, "ROLLBACK;"));
  assert.equal(query("-c","SELECT to_regclass('public.stripe_charge_refunds') IS NULL"),"t");
  query("-f","../migrations/021_atomic_stripe.sql");

  process.stdout.write("PASS 021 rollback\n");
  const cutover = readFileSync(resolve(folder,"../migrations/022_payment_cutover.sql"),"utf8");
  query("-c",cutover.replace(/COMMIT;\s*$/, "ROLLBACK;"));
  assert.equal(query("-c","SELECT to_regnamespace('stripe_control') IS NULL AND to_regprocedure('stripe_event_transition(text,text,uuid,text)') IS NOT NULL"),"t");
  query("-f","../migrations/022_payment_cutover.sql");
  query("-f","tests/atomic.sql");
  query("-f","tests/rollout.sql");
  process.stdout.write("PASS 022 rollback, rollout, legacy recovery, atomic failure, refund ordering\n");
  const server = launch(port, httpPort, secret, folder, password);
  server.stderr.resume();
  try {
    await once(server, "spawn");
    await ready(server,origin);
    function runSuite(file) {
      const suite = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs","run","--config",
        "supabase/opt075-qa/tests/vitest.config.mjs",file], {
        cwd: resolve(folder,"../.."), stdio: "inherit", windowsHide: true, timeout: 60000,
        env: { ...runtimeEnvironment(), OPT076_ORIGIN: origin, OPT076_TOKEN: serviceToken(secret) },
      });
      if (suite.error) throw suite.error;
      assert.equal(suite.status,0);
    }
    runSuite("weekly.test.mjs");
    assert.equal(query("-c","SELECT count(*) FROM payments WHERE stripe_session_id='cs_replay'"),"1");
    assert.equal(query("-c","SELECT count(*) FROM subscriptions WHERE status='active'"),"1");
    assert.equal(query("-c","SELECT count(*) FROM stripe_events WHERE event_id='evt_replay' AND processed_at IS NOT NULL AND lease_owner IS NULL"),"1");
    assert.equal(query("-c","SELECT count(*) FROM admin_audit_log WHERE action='weekly_report_sent'"),"12");
    query("-f","tests/payment.sql");
    runSuite("payment.test.mjs");
    assert.equal(query("-c","SELECT count(*) FROM subscriptions WHERE user_id='07900000-0000-4000-8000-000000000001' AND status='active' AND plan='monthly'"),"1");
    assert.equal(query("-c","SELECT count(*) FROM payments WHERE user_id='07900000-0000-4000-8000-000000000001'"),"2");
    assert.equal(query("-c","SELECT string_agg(status,',' ORDER BY stripe_session_id) FROM payments WHERE stripe_session_id IN ('cs_first','cs_recovered')"),"refunded,succeeded");
    assert.equal(query("-c","SELECT count(*) FROM stripe_events WHERE event_id IN ('evt_first','evt_refund','evt_old') AND processed_at IS NOT NULL AND lease_owner IS NULL"),"3");
    process.stdout.write("PASS 079 ledger, leases and entitlement\n");
    if (process.argv.includes("--browser")) {
      query("-f","tests/browser.sql");
      const trial = spawnSync(process.execPath, ["supabase/opt075-qa/tests/browser.mjs"], {
        cwd: resolve(folder,"../.."), stdio: "inherit", windowsHide: true, timeout: 60000,
        env: { ...runtimeEnvironment(), OPT076_ORIGIN: origin, OPT076_TOKEN: serviceToken(secret),
          OPT079_PLAYWRIGHT: process.env.OPT079_PLAYWRIGHT, OPT079_CHROME: process.env.OPT079_CHROME,
          LOCALAPPDATA: process.env.LOCALAPPDATA, USERPROFILE: process.env.USERPROFILE },
      });
      if (trial.error) throw trial.error;
      assert.equal(trial.status, 0);
      assert.equal(query("-c","SELECT status FROM payments WHERE stripe_session_id='cs_browser'"),"refunded");
    }
  } finally {
    if (server.pid && server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, "exit");
      server.kill();
      await stopped;
    }
  }
}
