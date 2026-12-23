import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const folder = fileURLToPath(new URL("../", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "opt075-"));
const cluster = join(root, "db");
const passwordFile = join(root, "password");
const password = randomBytes(32).toString("hex");
const apiPassword = randomBytes(32).toString("hex");
async function loopbackPort() {
  const listener = createServer(socket => socket.destroy());
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const chosen = listener.address().port;
  await new Promise((done, reject) => listener.close(error => error ? reject(error) : done()));
  return String(chosen);
}

const port = await loopbackPort();
const bin = process.env.PGBIN ?? "";
const local = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)));
const connection = ["-h", "127.0.0.1", "-p", port, "-U", "trial", "-XAtq", "-v", "ON_ERROR_STOP=1"];

function run(tool, args) {
  const execution = spawnSync(tool === "psql" && process.env.OPT077_PSQL ? process.env.OPT077_PSQL : join(bin, tool), args, {
    windowsHide: true, encoding: "utf8", cwd: folder, timeout: 60000,
    stdio: tool === "pg_ctl" ? "ignore" : "pipe",
    env: { ...local, PGPASSWORD: password, OPT076_DB_PASSWORD: apiPassword, PGCONNECT_TIMEOUT: "4", PGCLIENTENCODING: "UTF8" },
  });
  if (execution.error) throw execution.error;
  if (execution.status !== 0) throw new Error(execution.stderr?.slice(-600) || tool + " failed");
  return execution.stdout?.trim();
}

function query(...args) {
  return run("psql", [...connection, "-d", "opt075_test", ...args]);
}

function boot() {
  writeFileSync(passwordFile, password, { flag: "wx", mode: 0o600 });
  run("initdb", ["-D", cluster, "--no-locale", "-E", "UTF8", "-U", "trial",
    "-A", "scram-sha-256", "--pwfile=" + passwordFile, "--no-sync"]);
  rmSync(passwordFile);
  run("pg_ctl", ["-D", cluster, "-l", join(root, "server.log"), "-w", "-o",
    "-h 127.0.0.1 -p " + port + " -c jit=off", "start"]);
  const admin = [...connection, "-d", "postgres"];
  assert.equal(resolve(run("psql", [...admin, "-c", "SHOW data_directory"])), resolve(cluster));
  run("psql", [...admin, "-c", "CREATE DATABASE opt075_test"]);
  query("-f", "tests/bootstrap.sql");
}

const failures = [
  ["ALTER TABLE discord_webhooks ALTER COLUMN id DROP DEFAULT; ALTER TABLE discord_webhooks ALTER COLUMN id TYPE text USING id::text",
    "ALTER TABLE discord_webhooks ALTER COLUMN id TYPE uuid USING id::uuid; ALTER TABLE discord_webhooks ALTER COLUMN id SET DEFAULT uuid_generate_v4()", "discord_webhooks.id"],
  ["CREATE SCHEMA calculator_status_qa", "DROP SCHEMA calculator_status_qa", "shared status"],
  ["ALTER TABLE payments RENAME amount_cents TO old_cents",
    "ALTER TABLE payments RENAME old_cents TO amount_cents", "payments.amount_cents"],
  ["ALTER TABLE users DISABLE ROW LEVEL SECURITY", "ALTER TABLE users ENABLE ROW LEVEL SECURITY", "users.id"],
  ["GRANT SELECT(url) ON discord_webhooks TO anon", "REVOKE SELECT(url) ON discord_webhooks FROM anon", "client grants"],
  ["ALTER ROLE service_role NOBYPASSRLS", "ALTER ROLE service_role BYPASSRLS", "service role"],
  ["GRANT EXECUTE ON FUNCTION p53_admin_state(uuid) TO authenticated",
    "REVOKE EXECUTE ON FUNCTION p53_admin_state(uuid) FROM authenticated", "p53_admin_state"],
  ["ALTER FUNCTION p52_finance(timestamptz) SECURITY DEFINER",
    "ALTER FUNCTION p52_finance(timestamptz) SECURITY INVOKER", "p52_finance"],
];

function testDrift() {
  const baseline = query("-f", "audit.sql");
  assert.match(baseline, /\|t\|\|27\|/);
  for (const [change, restore, reason] of failures) {
    query("-c", change);
    assert.ok(query("-f", "audit.sql").includes(reason), reason);
    assert.throws(() => query("-v", "opt075_commit=on", "-f", "recover.sql"), /QA contract mismatch/);
    query("-c", restore);
    assert.equal(query("-f", "audit.sql"), baseline);
  }
  process.stdout.write("PASS rejected drift cases " + failures.length + "\n");
}

try {
  boot();
  process.stdout.write("PostgreSQL " + query("-c", "SHOW server_version") + "\n");
  assert.throws(() => query("-f", "recover.sql"), /Missing isolated QA marker/);
  const log = query("-f", "tests/recovery.sql");
  assert.match(log, /PASS clean=37 partial=27 recovered=0 restored=27/);
  process.stdout.write(log.split("\n").at(-1) + "\n");
  const { verifyNames } = await import('./names.mjs');
  verifyNames(query);
  testDrift();
  if (process.argv.includes("--weekly")) {
    const { verifyWeekly } = await import("./weekly.mjs");
    await verifyWeekly({ query, port, folder, httpPort: await loopbackPort(), password: apiPassword });
  }
} finally {
  if (existsSync(join(cluster, "postmaster.pid"))) run("pg_ctl", ["-D", cluster, "-m", "fast", "-w", "stop"]);
  if (!existsSync(join(cluster, "postmaster.pid"))) rmSync(root, { recursive: true, force: true });
}
