import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { transport } from "../../p52/tests/transport.mjs";

const uid = "a135d926-af61-42c7-bb4b-ae34c9ec5058";
export async function prepareIntegrated(client) {
  if (process.env.P54_SMALL === "1") {
    await client.query(`
      DELETE FROM formula_usage WHERE created_at < '2026-03-09 04:00Z';
      DELETE FROM page_views WHERE id > 540;
      DELETE FROM payments WHERE id BETWEEN 301 AND 3000;
      ANALYZE;
    `);
  }
  const migration = readFileSync("supabase/migrations/010_security_hardening.sql","utf8");
  const quota = migration.match(/CREATE OR REPLACE FUNCTION public\.consume_rate_limit[\s\S]+?TO service_role;/);
  assert.ok(quota);
  await client.query(`
    ALTER TABLE users ALTER COLUMN id TYPE uuid USING md5(id::text)::uuid;
    ALTER TABLE users ADD email text, ADD plan text DEFAULT 'free',
      ADD is_admin boolean DEFAULT false, ADD is_banned boolean DEFAULT false;
    UPDATE users SET id='${uid}', is_admin=true, email='profile@example.invalid' WHERE name='test-1';
    CREATE TABLE user_session_revocations(user_id uuid PRIMARY KEY, revoked_at timestamptz NOT NULL);
    GRANT SELECT ON user_session_revocations TO service_role;
    CREATE TABLE rate_limits(identifier text PRIMARY KEY, count integer, reset_at timestamptz);
    ${quota[0]}
  `);
  await client.query(readFileSync("supabase/migrations/016_admin_state.sql","utf8"));
}

async function identity(pool, url, frame, denied) {
  const name = url.pathname.split("/").at(-1);
  if (name === "consume_rate_limit") {
    const args = JSON.parse(frame.body);
    const quota = await pool.query("select * from consume_rate_limit($1,$2,$3)",
      [randomUUID(),args.p_limit,args.p_window_ms]);
    return Response.json(quota.rows);
  }
  if (name === "p53_admin_state") {
    assert.equal(JSON.parse(frame.body).p_user_id, uid);
    const state = await pool.query("select p53_admin_state($1) as snapshot",[uid]);
    const snapshot = state.rows[0].snapshot;
    return Response.json(denied ? {...snapshot,is_admin:false} : snapshot);
  }
  if (url.searchParams.get("id") === "eq." + uid && name === "users") {
    const fields = url.searchParams.get("select")==="is_admin,plan" ? "is_admin,plan":"id,name,email,is_admin,is_banned";
    const account = await pool.query("select "+fields+" from users where id=$1",[uid]);
    return Response.json(denied ? {...account.rows[0],is_admin:false} : account.rows[0]);
  }
  if (name !== "user_session_revocations") return null;
  assert.equal(url.searchParams.get("user_id"), "eq."+uid);
  const cutoff = await pool.query("select revoked_at from user_session_revocations where user_id=$1",[uid]);
  assert.equal(cutoff.rowCount,0);
  return Response.json({code:"PGRST116"},{status:406});
}

export async function answer(pool, frame, probe, denied) {
  const url = new URL(frame.url);
  const at = performance.now();
  const auth = await identity(pool,url,frame,denied);
  const reply = auth ?? await transport(pool,probe)(frame.url,frame);
  probe.dbMs += performance.now() - at;
  if (auth) probe.authCalls++;
  const body = await reply.text();
  probe.totalBytes += Buffer.byteLength(body);
  return {id:frame.id,status:reply.status,headers:Object.fromEntries(reply.headers),
    text:frame.method==="HEAD"?null:body};
}
