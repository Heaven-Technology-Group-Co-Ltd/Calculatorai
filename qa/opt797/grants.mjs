// OPT-07.10 H2 grant verification. Disposable loopback PG17 cluster only.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const qaFolder = join(root, "supabase", "opt075-qa");
const bin = process.env.PGBIN || "C:\\Program Files\\PostgreSQL\\17\\bin";
const win = process.platform === "win32";
const tool = (name) => join(bin, win ? name + ".exe" : name);
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|SYSTEMROOT|TEMP|TMP|HOME|WINDIR)$/i.test(key)));
const work = mkdtempSync(join(tmpdir(), "opt797-grants-"));
const cluster = join(work, "db");
const password = randomBytes(24).toString("hex");
let pgPort, pgStarted = false, passed = 0;
const ok = (name) => { passed++; process.stdout.write("PASS " + name + "\n"); };

function pg(...args) {
  const out = spawnSync(tool("psql"), args, { cwd: qaFolder, windowsHide: true, encoding: "utf8", timeout: 60000,
    env: { ...baseEnv, PGPASSWORD: password, PGCLIENTENCODING: "UTF8", PGCONNECT_TIMEOUT: "4" }, stdio: ["ignore", "pipe", "pipe"] });
  if (out.error) throw out.error;
  if (out.status !== 0) throw new Error((out.stderr || "psql failed").slice(-1200));
  return out.stdout.trim();
}
const db = (sql) => pg("-h", "127.0.0.1", "-p", pgPort, "-U", "trial", "-XAtq", "-d", "opt075_test", "-c", sql);
const MIGRATIONS = [
  "019_discord_webhook_name.sql", "020_stripe_event_leases.sql", "021_atomic_stripe.sql",
  "022_payment_cutover.sql", "023_site_settings_updated_by.sql", "024_admin_mutation_atomicity.sql",
  "025_service_role_grants.sql",
];

// Every table|privilege the 015/018/020/021/022/024 RPCs and their caller paths need.
const REQUIREMENTS = `
  SELECT 'accounts' AS tbl, p AS priv FROM unnest(ARRAY['SELECT','INSERT','UPDATE']) p
  UNION ALL SELECT 'ba_sessions', p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
  UNION ALL SELECT 'verification_tokens', p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
  UNION ALL SELECT 'user_session_revocations', p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
  UNION ALL SELECT 'stripe_events', p FROM unnest(ARRAY['SELECT','INSERT','UPDATE']) p
  UNION ALL SELECT 'refunds', p FROM unnest(ARRAY['SELECT']) p
  UNION ALL SELECT 'admin_audit_log', p FROM unnest(ARRAY['SELECT','INSERT','DELETE']) p`;

const COLUMNS = `
  SELECT tbl, col, priv FROM (VALUES
    ('users','id','SELECT'), ('users','name','SELECT'), ('users','email','SELECT'), ('users','email_verified','SELECT'),
    ('users','is_admin','SELECT'), ('users','is_banned','SELECT'), ('users','banned_at','SELECT'), ('users','banned_reason','SELECT'),
    ('users','plan','SELECT'), ('users','session_version','SELECT'), ('users','created_at','SELECT'), ('users','updated_at','SELECT'),
    ('users','is_banned','UPDATE'), ('users','banned_at','UPDATE'), ('users','banned_reason','UPDATE'), ('users','plan','UPDATE'),
    ('users','name','UPDATE'), ('users','is_admin','UPDATE'), ('users','email_verified','UPDATE'), ('users','last_active_at','UPDATE'),
    ('users','role','UPDATE'), ('users','banned','UPDATE'), ('users','ban_reason','UPDATE'), ('users','ban_expires','UPDATE'),
    ('users','id','INSERT'), ('users','email','INSERT'), ('users','name','INSERT'), ('users','is_admin','INSERT'), ('users','is_banned','INSERT'),
    ('accounts','user_id','SELECT'), ('accounts','password','SELECT'), ('accounts','password','UPDATE'),
    ('payments','user_id','SELECT'), ('payments','stripe_session_id','SELECT'), ('payments','stripe_payment_intent_id','SELECT'),
    ('payments','amount_cents','SELECT'), ('payments','currency','SELECT'), ('payments','status','SELECT'), ('payments','metadata','SELECT'),
    ('payments','status','UPDATE'), ('payments','updated_at','UPDATE'),
    ('payments','amount_cents','INSERT'), ('payments','currency','INSERT'), ('payments','status','INSERT'), ('payments','user_id','INSERT'),
    ('subscriptions','user_id','SELECT'), ('subscriptions','plan','SELECT'), ('subscriptions','amount_monthly','SELECT'),
    ('subscriptions','status','SELECT'), ('subscriptions','started_at','SELECT'), ('subscriptions','cancelled_at','SELECT'),
    ('subscriptions','plan','UPDATE'), ('subscriptions','amount_monthly','UPDATE'), ('subscriptions','cancelled_at','UPDATE'),
    ('subscriptions','user_id','INSERT'), ('subscriptions','plan','INSERT'), ('subscriptions','amount_monthly','INSERT'), ('subscriptions','status','INSERT'),
    ('site_settings','key','SELECT'), ('site_settings','value','SELECT'), ('site_settings','updated_at','SELECT'), ('site_settings','updated_by','SELECT'),
    ('site_settings','key','INSERT'), ('site_settings','value','INSERT'), ('site_settings','updated_at','INSERT'), ('site_settings','updated_by','INSERT'),
    ('site_settings','value','UPDATE'), ('site_settings','updated_at','UPDATE'), ('site_settings','updated_by','UPDATE')
  ) AS c(tbl, col, priv)`;

const DENIED = [
  ["service_role", "users", "password_hash", "SELECT"],
  ["service_role", "users", "password_hash", "UPDATE"],
  ["service_role", "payments", "customer_email", "SELECT"],
  ["service_role", "refunds", "id", "UPDATE"],
  ["anon", "users", "password_hash", "SELECT"],
  ["anon", "payments", "id", "SELECT"],
  ["authenticated", "users", "password_hash", "SELECT"],
  ["authenticated", "site_settings", "value", "UPDATE"],
];

const DENIED_TABLE = [
  ["service_role", "payments", "DELETE"],
  ["service_role", "stripe_events", "DELETE"],
  ["service_role", "refunds", "INSERT"],
  ["service_role", "admin_audit_log", "UPDATE"],
  ["service_role", "admin_audit_log", "TRUNCATE"],
];

function assertGrants() {
  const missing = db(`WITH req AS (${REQUIREMENTS}) SELECT coalesce(string_agg(tbl || ':' || priv, ',' ORDER BY tbl, priv), '') FROM req
    WHERE NOT has_table_privilege('service_role', 'public.' || tbl, priv)`);
  assert.equal(missing, "", "missing service_role table privileges: " + missing);
  ok("all required table privileges granted to service_role (6 tables; users/payments/subscriptions/page_views/site_settings are column-scoped)");
  const missingCols = db(`WITH req AS (${COLUMNS}) SELECT coalesce(string_agg(tbl || '.' || col || ':' || priv, ',' ORDER BY tbl, col, priv), '') FROM req
    WHERE NOT has_column_privilege('service_role', 'public.' || tbl, col, priv)`);
  assert.equal(missingCols, "", "missing service_role column privileges: " + missingCols);
  ok("all required column privileges granted to service_role");
  const seq = db(`SELECT has_sequence_privilege('service_role', pg_get_serial_sequence('public.payments','id'), 'USAGE')
    AND has_sequence_privilege('service_role', pg_get_serial_sequence('public.payments','id'), 'SELECT')`);
  assert.equal(seq, "t");
  ok("payments id sequence USAGE/SELECT granted to service_role");
  for (const [role, tbl, col, priv] of DENIED) {
    const allowed = db(`SELECT has_column_privilege('${role}', 'public.${tbl}', '${col}', '${priv}')`);
    assert.equal(allowed, "f", role + " must not have " + priv + " on " + tbl + "." + col);
  }
  for (const [role, tbl, priv] of DENIED_TABLE) {
    const allowed = db(`SELECT has_table_privilege('${role}', 'public.${tbl}', '${priv}')`);
    assert.equal(allowed, "f", role + " must not have " + priv + " on " + tbl);
  }
  assert.equal(db(`SELECT has_function_privilege('anon','public.admin_ban_user(text,uuid,text)','EXECUTE') OR has_function_privilege('authenticated','public.admin_save_settings(text,jsonb)','EXECUTE')`), "f");
  ok("least privilege: secrets/PII columns and DELETE/UPDATE limits denied to service_role, anon/authenticated denied");
  const probe = db(`BEGIN;
    SET LOCAL ROLE service_role;
    INSERT INTO public.stripe_events(event_id,event_type,processed_at,lease_owner,lease_until)
      VALUES ('evt_025_probe','checkout.session.completed',NULL,gen_random_uuid(),clock_timestamp()+interval '1 minute');
    UPDATE public.stripe_events SET lease_until=clock_timestamp() WHERE event_id='evt_025_probe';
    INSERT INTO public.payments(user_id,stripe_session_id,amount_cents,currency,status,product_name)
      VALUES (NULL,'cs_025_probe',999,'usd','succeeded','Probe');
    INSERT INTO public.payments(user_id,stripe_session_id,amount_cents,currency,status,product_name)
      VALUES (NULL,'cs_025_probe_2',999,'usd','succeeded','Probe');
    SELECT (SELECT count(*) FROM public.payments) = 2;
    ROLLBACK;`);
  assert.equal(probe.split("\n").find((line) => /^[tf]$/.test(line.trim())), "t", probe);
  ok("service_role leases stripe_events and inserts payments (sequence advances) on a bare migrated DB");
}

try {
  const listener = createServer((socket) => socket.destroy());
  listener.listen(0, "127.0.0.1"); await once(listener, "listening");
  pgPort = String(listener.address().port);
  await new Promise((r) => listener.close(r));
  const pwfile = join(work, "pg-pass"); writeFileSync(pwfile, password, { mode: 0o600 });
  const pgRun = (name, args) => {
    const out = spawnSync(tool(name), args, { cwd: work, windowsHide: true, encoding: "utf8", timeout: 60000,
      env: { ...baseEnv, PGPASSWORD: password, PGCLIENTENCODING: "UTF8" }, stdio: name === "pg_ctl" ? "ignore" : ["ignore", "pipe", "pipe"] });
    if (out.error) throw out.error;
    if (out.status !== 0) throw new Error(name + ": " + (out.stderr || out.stdout).slice(-800));
    return out.stdout;
  };
  pgRun("initdb", ["-D", cluster, "--no-locale", "-E", "UTF8", "-U", "trial", "-A", "scram-sha-256", "--pwfile=" + pwfile, "--no-sync"]);
  pgRun("pg_ctl", ["-D", cluster, "-l", join(work, "postgres.log"), "-w", "-o", "-h 127.0.0.1 -p " + pgPort + " -c jit=off", "start"]);
  pgStarted = true;
  const conn = ["-h", "127.0.0.1", "-p", pgPort, "-U", "trial", "-XAtq", "-v", "ON_ERROR_STOP=1"];
  assert.equal(resolve(pg(...conn, "-d", "postgres", "-c", "SHOW data_directory")), resolve(cluster));
  pg(...conn, "-d", "postgres", "-c", "CREATE DATABASE opt075_test");
  pg(...conn, "-d", "opt075_test", "-f", "tests/bootstrap.sql");
  for (const name of MIGRATIONS) pg(...conn, "-d", "opt075_test", "-f", join(root, "supabase", "migrations", name));
  ok("disposable PG17 + migrations 001-025 (no implicit grants)");
  assertGrants();
  pg(...conn, "-d", "opt075_test", "-f", join(root, "supabase", "migrations", "025_service_role_grants.sql"));
  assertGrants();
  ok("025 re-application is idempotent");
  process.stdout.write("PASS " + passed + " service_role grant checks\n");
} catch (error) {
  process.stderr.write("FAILED " + (error instanceof Error ? error.stack : String(error)) + "\n");
  process.exitCode = 1;
} finally {
  if (pgStarted) {
    try { spawnSync(tool("pg_ctl"), ["-D", cluster, "-m", "immediate", "stop"], { cwd: work, windowsHide: true, stdio: "ignore", timeout: 30000 }); } catch {}
  }
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
