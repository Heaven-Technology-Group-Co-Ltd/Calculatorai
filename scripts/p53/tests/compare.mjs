import { vi } from "vitest";
import { performance } from "node:perf_hooks";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { openDatabase } from "../../p52/tests/transport.mjs";
import { id, session } from "../../p50/tests/fixtures.mjs";
import { customSessionPayload } from "@/lib/auth-config";
import { auth } from "@/lib/auth";
import { checkAdminGate as before } from "../../../.wrangler/p52/before-admin.ts";
import { checkAdminGate as after } from "@/lib/admin/admin-gate";

const state = { inside: false, gate: before };

async function timedGate(request, options) {
  state.calls = 0;
  state.inside = true;
  const start = performance.now();
  try {
    const decision = await state.gate(request, options);
    state.duration = performance.now() - start;
    state.decision = decision;
    return decision;
  } finally {
    state.inside = false;
  }
}

async function read(pool, url, options) {
  state.calls++;
  if (url.pathname === "/rest/v1/rpc/p53_admin_state") {
    assert.deepEqual(JSON.parse(options.body), {p_user_id:id});
    const reply = await pool.query("select public.p53_admin_state($1) as account",[id]);
    const snapshot = reply.rows[0].account;
    return Response.json(state.demoted ? { ...snapshot, is_admin: false } : snapshot);
  }
  const account = url.pathname === "/rest/v1/users";
  if (!account) assert.equal(url.pathname,"/rest/v1/user_session_revocations");
  assert.equal(url.searchParams.get(account ? "id" : "user_id"), "eq." + id);
  if (account && url.searchParams.get("select")==="is_admin,plan") {
    const profile = await pool.query("select is_admin, plan from users where id=$1",[id]);
    return Response.json(profile.rows[0]);
  }
  const select = account ? "select id,name,email,is_admin,is_banned from users where id=$1"
    : "select revoked_at from user_session_revocations where user_id=$1";
  const reply = await pool.query(select,[id]);
  if (!reply.rowCount) return Response.json({code:"PGRST116"},{status:406});
  return Response.json(reply.rows[0]);
}

function intercept(pool, transport) {
  vi.spyOn(auth.api,"getSession").mockImplementation(async () => state.inside ? customSessionPayload(session) : session);
  vi.doMock("@/lib/admin/admin-gate", () => ({ checkAdminGate: timedGate }));
  vi.stubGlobal("fetch", async (target, options) => {
    const url = new URL(target);
    assert.equal(["db.invalid","discord.com"].includes(url.hostname),true);
    if (!state.inside || url.pathname.endsWith("/consume_rate_limit")) return transport(target,options);
    try {
      return await read(pool,url,options);
    } catch (failure) {
      state.failure = failure;
      return Response.json({code:"P53_TEST_FAILURE"},{status:400});
    }
  });
}

async function inventory(routes) {
  const methods = [];
  for (const [file, load] of Object.entries(routes)) {
    const path = file.split("/api/")[1].slice(0,-9);
    if (!/^(analytics\/|finance\/|users\b|settings\b|stats$|auth\/admin-check$)/.test(path)) continue;
    for (const [verb, handler] of Object.entries(await load())) {
      if (!/^(GET|POST|DELETE|PUT|PATCH)$/.test(verb)) continue;
      if (path.endsWith("/impersonate") && verb==="DELETE") continue;
      methods.push({path,verb,handler});
    }
  }
  assert.equal(methods.length,33);
  return methods;
}

async function run(invoke, method, gate) {
  state.gate = gate;
  state.decision = null;
  const sample = await invoke(method.path, method.verb, method.handler);
  if (state.failure) throw state.failure;
  assert.equal(state.decision?.ok,true,method.verb+" "+method.path+" "+JSON.stringify(state.decision?.failure));
  assert.equal(state.calls,gate===before ? 3 : 1);
  assert.ok(sample.code>=200 && sample.code<300,method.verb+" "+method.path+" "+sample.code+" "+sample.trace);
  return {ms:state.duration, decision:state.decision,code:sample.code,bytes:sample.bytes,handler:sample.duration};
}

function summarize(samples) {
  const sorted = [...samples].sort((a,b)=>a-b);
  const quantile = p => sorted[Math.ceil(p*sorted.length)-1];
  return {n:sorted.length,p50:quantile(.5),p95:quantile(.95),p99:quantile(.99)};
}

async function compare(methods, invoke, trial) {
  const timings = {before:[],after:[]};
  const totals = {before:[],after:[]};
  const matrix = [];
  for (const method of methods) {
    const reference = await run(invoke,method,before);
    const local = {before:[],after:[]};
    for (let i=0;i<40;i++) {
      for (const name of (i+trial)%2 ? ["before","after"] : ["after","before"]) {
        const sample = await run(invoke,method,name==="before"?before:after);
        assert.deepEqual(sample.decision,reference.decision);
        assert.equal(sample.code,reference.code);
        assert.equal(sample.bytes,reference.bytes);
        local[name].push(sample.ms);
        timings[name].push(sample.ms);
        totals[name].push(sample.handler);
      }
    }
    matrix.push({method:method.verb+" "+method.path,before:summarize(local.before),after:summarize(local.after)});
  }
  return {trial,before:summarize(timings.before),after:summarize(timings.after),
    handlerBefore:summarize(totals.before),handlerAfter:summarize(totals.after),matrix};
}

async function checkDemotion(methods, invoke) {
  state.gate = after;
  state.demoted = true;
  for (const method of methods) {
    state.decision = null;
    const sample = await invoke(method.path, method.verb, method.handler);
    if (state.failure) throw state.failure;
    assert.equal(state.decision?.failure?.status, 403);
    assert.equal(sample.code, 403);
    assert.equal(state.calls, 1);
    assert.equal(sample.trace, "consume_rate_limit");
  }
}

export async function compareAdmin(routes, transport, invoke) {
  const pool = openDatabase();
  vi.stubEnv("P53_ADMIN_STATE_RPC","true");
  vi.stubEnv("P52_REPORTING_RPC","false");
  vi.stubEnv("STRIPE_RECURRING_ENABLED","false");
  vi.useFakeTimers({toFake:["Date"]});
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  try {
    intercept(pool, transport);
    const methods = await inventory(routes);
    const trials = [];
    for (let trial=1;trial<=3;trial++) trials.push(await compare(methods,invoke,trial));
    await checkDemotion(methods, invoke);
    mkdirSync(".wrangler/p53",{recursive:true});
    writeFileSync(".wrangler/p53/admin.json",JSON.stringify(trials,null,2));
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.doUnmock("@/lib/admin/admin-gate");
    await pool.end();
  }
}
