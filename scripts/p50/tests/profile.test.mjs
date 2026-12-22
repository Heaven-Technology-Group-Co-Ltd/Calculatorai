import { expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { mkdirSync, writeFileSync } from "node:fs";
import { setImmediate as tick } from "node:timers/promises";
import { session, stripe, inputs, row, snapshot } from "./fixtures.mjs";

vi.mock("@/lib/auth",()=>({auth:{handler:async request=>(await vi.importActual("@/lib/auth")).auth.handler(request),api:{
  revokeUserSessions:async()=>undefined,getSession:async()=>session,impersonateUser:async()=>({headers:new Headers()}),
  stopImpersonating:async()=>({headers:new Headers()})}}}));
vi.mock("@/lib/email",()=>({sendEmail:async()=>undefined,senderAddress:()=>"test@example.invalid"}));
vi.mock("@/lib/stripe",()=>({getStripe:()=>stripe}));
vi.mock("bcryptjs",()=>({default:{hash:async()=>"fixture",compare:async()=>false}}));
vi.mock("@/lib/admin/log-dispatcher",()=>({sendAdminLog:async()=>undefined}));
vi.mock("@/lib/status/probes",()=>({}));

const routes = import.meta.glob("../../../src/app/api/**/route.ts");
const verbs = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;
let waves = [];
let delay = 0;
let large = false;
const rows = Array.from({length:1000},(_,index)=>({created_at:new Date().toISOString(),session_id:"s"+index,formula_id:"f"+index%20,country:"TH",referrer:"",path:"/"}));
const visits = rows.map((visit,index)=>({
  ...visit, id:"00000000-0000-4000-8000-"+String(index+1).padStart(12,"0"),
}));
const payments = Array.from({length:3000},(_,index)=>({
  id:index+1, amount_cents:100, currency:"usd", created_at:rows[index%1000].created_at,
}));

function scanPage(table,url) {
  const cursor = url.searchParams.get("id")?.slice(3);
  if (table==="payments") {
    const start = Number(cursor ?? 0);
    const remaining = (large ? payments.length : 1) - start;
    const page = payments.slice(start,start+Math.min(1000,remaining));
    return Response.json(page,{headers:{"content-range":"0-"+(page.length-1)+"/"+remaining}});
  }
  const sample = large ? visits : visits.slice(0,1);
  return Response.json(sample.filter(visit=>visit.id > (cursor ?? "")));
}

function bulk(table,url) {
  if (["formula_usage","page_views"].includes(table)) return rows;
  return [];
}
let pending = 0;
let route = "";
const diagnostic = process.env.P50_AUTH_CHECK==="1";
const adminBenchmark = process.env.P53_BENCH==="1";
const blocked = new Set();

function response(url, options) {
  const table = url.pathname.split("/").at(-1);
  if (diagnostic && table==="users") return {email_verified:false,is_banned:false};
  if (large && ["payments","formula_usage","page_views"].includes(table)) return bulk(table,url);
  if (table==="consume_rate_limit") return [{allowed:true,current_count:1,reset_at:"2099-01-01T00:00:00Z"}];
  if (table==="users" && url.searchParams.get("select")?.includes("is_admin") && url.searchParams.get("select")?.includes("id,")) return {...row,is_admin:true};
  if (table==="status_p2_read") return snapshot();
  if (table==="users" && route==="auth/register") return [];
  const accept = new Headers(options.headers).get("accept") ?? "";
  if (accept.includes("object")) return row;
  if (url.searchParams.has("email") || url.searchParams.has("token")) return [row];
  return [];
}

async function transport(target, options={}) {
  const url = new URL(target instanceof Request ? target.url : target);
  const db = url.hostname==="db.invalid";
  const hook = url.hostname==="discord.com";
  if (!db && !hook) blocked.add(url.hostname);
  const table = db ? url.pathname.split("/").at(-1) : "outbound";
  if (pending++===0) waves.push([]);
  waves.at(-1).push(table);
  if (delay) await new Promise(resolve=>setTimeout(resolve,delay));
  else await tick();
  pending--;
  if (table==="discord_webhooks" && route==="analytics/report") return Response.json([row]);
  const traffic = table==="page_views" && route==="analytics/traffic";
  const count = traffic && large ? visits.length : 1;
  const headers = {"content-range":"0-0/"+count};
  if (options.method==="HEAD") return new Response(null,{headers});
  if (traffic || (table==="payments" && url.searchParams.get("order")==="id.asc")) return scanPage(table,url);
  return Response.json(db ? response(url,options) : {},{headers});
}

function setup() {
  vi.stubGlobal("fetch",transport);
  const settings = {BETTER_AUTH_SECRET:"fixture-only-7EvoW3vCXn5TjkGeaH9eq467",BETTER_AUTH_URL:"https://profile.invalid",SUPABASE_URL:"https://db.invalid",SUPABASE_SERVICE_ROLE_KEY:"fixture",
    STATUS_SOURCE:"scheduled",CALCULATORAI_NEW_CHECKOUT_ENABLED:"true",
    NEXT_PUBLIC_APP_URL:"https://profile.invalid",ADMIN_API_SHARED_SECRET:"fixture",DISCORD_ADMIN_IDS:"123456789012345678"};
  for(const [key,value] of Object.entries(settings)) vi.stubEnv(key,value);
}

function authPath(method) {
  if(method!=="POST") return "get-session";
  return diagnostic ? "sign-in/email" : "sign-out";
}

async function invoke(method,handler,index) {
  const target = route.startsWith("users") || route==="history/[id]" ? "d2f96788-69fc-4d19-8231-1c1d72040e6a" : "1";
  const path = route.replace("[id]",target).replace("[...all]",authPath(method));
  const headers = {"content-type":"application/json","cf-connecting-ip":"192.0.2."+index,
    "stripe-signature":"fixture",origin:"https://profile.invalid"};
  const body = ["GET","HEAD"].includes(method) ? undefined : JSON.stringify(diagnostic ? inputs["auth/register"] : inputs[route]??{});
  headers.cookie="calc.admin-backup=fixture";
  if(route==="admin/control"){
    const {buildAdminCanonicalPayload}=await import("@/contracts/admin-control");
    const {createHmacSignature}=await import("@/lib/admin/hmac");
    const stamp=String(Date.now());
    const caller=process.env.DISCORD_ADMIN_IDS;
    headers["x-caller-id"]=caller;
    headers["x-timestamp"]=stamp;
    headers["x-signature"]=createHmacSignature(buildAdminCanonicalPayload(stamp,caller,body,"unknown"));
  }
  const request = new NextRequest("https://profile.invalid/api/"+path+"?session_id=cs_test_fixture",{method,headers,body});
  waves = [];
  const start = performance.now();
  const reply = await handler(request,{params:Promise.resolve({id:target})});
  const bytes = (await reply.arrayBuffer()).byteLength;
  const duration = performance.now()-start;
  expect(pending).toBe(0);
  return {duration,code:reply.status,bytes,trace:waves.map(group=>group.join("+")).join(" → ")};
}

async function scenario(method,handler,count) {
  const trials = [];
  for (let n=0;n<count;n++) trials.push(await invoke(method,handler,40+n));
  const sorted = trials.sort((a,b)=>a.duration-b.duration);
  return sorted[Math.floor(count/2)];
}

const scaling = new Set(["finance/revenue","stats","analytics/funnel","analytics/report","analytics/traffic","analytics/sessions","analytics/formulas"]);
async function profile(method,handler) {
  const cold = await invoke(method,handler,1);
  const samples = [];
  for(let index=2;index<=31;index++) samples.push(await invoke(method,handler,index));
  const ordered = samples.map(sample=>sample.duration).sort((a,b)=>a-b);
  const codes = [...new Set(samples.map(sample=>sample.code))];
  const traces = [...new Set(samples.map(sample=>sample.trace))];
  delay=10;
  const delayed=await scenario(method,handler,3);
  delay=0;
  large=scaling.has(route);
  const scaled=large ? await scenario(method,handler,9) : null;
  large=false;
  return {route,method,cold,codes,traces,delayed,scaled,p50:ordered[14],p95:ordered[28],bytes:samples[0].bytes};
}

test.runIf(adminBenchmark)("paired admin gate across protected API methods",async()=>{
  setup();
  const { compareAdmin } = await import("../../p53/tests/compare.mjs");
  await compareAdmin(routes, transport, async (name,method,handler)=>{
    route=name;
    return invoke(method,handler,1);
  });
  expect(blocked.size).toBe(0);
});

test.runIf(diagnostic && !adminBenchmark)("unverified sign-in must return forbidden",async()=>{
  setup();
  route="auth/[...all]";
  const {POST}=await import("../../../src/app/api/auth/[...all]/route.ts");
  const sample=await invoke("POST",POST,1);
  expect(blocked.size).toBe(0);
  expect(sample.trace).toBe("consume_rate_limit → consume_rate_limit → users");
  expect(sample.code).toBe(403);
});

test.skipIf(diagnostic || adminBenchmark)("offline route inventory",async()=>{
  setup();
  const report = [];
  for(const [file,load] of Object.entries(routes)){
    route = file.split("/api/")[1].slice(0,-9);
    const handlers = await load();
    for(const [method,handler] of Object.entries(handlers)){
      if(verbs.test(method)) report.push(await profile(method,handler));
    }
  }
  mkdirSync(".wrangler/p50",{recursive:true});
  writeFileSync(".wrangler/p50/profile.json",JSON.stringify(report,null,2));
  expect(report.filter(entry=>!["[...path]","auth/[...all]"].includes(entry.route) && entry.codes.some(code=>code>=400)).map(entry=>entry.route)).toEqual([]);
  expect(report.flatMap(entry=>[entry.cold.code,...entry.codes,entry.delayed.code,entry.scaled?.code??200]).filter(code=>code>=500)).toEqual([]);
  expect(report.length).toBe(62);
  for(const entry of report) {
    expect(entry.codes).toHaveLength(1);
    expect(entry.cold.code).toBe(entry.codes[0]);
    expect(entry.delayed.code).toBe(entry.codes[0]);
    if(entry.scaled) expect(entry.scaled.code).toBe(entry.codes[0]);
  }
  expect(blocked).toEqual(new Set());
  expect(new Set(report.map(entry=>entry.route)).size).toBe(Object.keys(routes).length);
});
