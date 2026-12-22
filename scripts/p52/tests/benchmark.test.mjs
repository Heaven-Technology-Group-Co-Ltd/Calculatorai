import { expect, test, vi } from "vitest";
import { performance } from "node:perf_hooks";
import { writeFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { openDatabase, transport } from "./transport.mjs";

vi.mock("@/lib/admin/admin-gate",()=>({checkAdminGate:async()=>({ok:true,user:{id:"admin"}})}));
const endpoints = {
  report: [()=>import("../../../.wrangler/p52/baseline/analytics/report/route.ts"),()=>import("@/app/api/analytics/report/route")],
  stats: [()=>import("../../../.wrangler/p52/baseline/stats/route.ts"),()=>import("@/app/api/stats/route")],
  finance: [()=>import("../../../.wrangler/p52/baseline/finance/revenue/route.ts"),()=>import("@/app/api/finance/revenue/route")],
};
const probe = {};
async function sample(handler, days, enabled) {
  vi.stubEnv("P52_REPORTING_RPC",String(enabled));
  Object.assign(probe,{calls:0,bytes:0,events:[],message:null,failure:null});
  const method = handler.POST ? "POST" : "GET";
  const request = new NextRequest("https://local.invalid/api/test?days="+days,
    {method,body:method==="POST"?"{}":undefined});
  const start = performance.now();
  const reply = await handler[method](request);
  const body = await reply.json();
  const ms = performance.now()-start;
  if(probe.failure) throw probe.failure;
  expect(reply.status).toBe(200);
  if(method==="POST") expect(probe.events).toEqual(["audit","delivery"]);
  return {ms,calls:probe.calls,bytes:probe.bytes,output:{body,message:probe.message}};
}

async function measure(handler,enabled,reference) {
  const timings=[];
  for(let i=0;i<50;i++) {
    const current=await sample(handler,30,enabled);
    expect(current.output).toEqual(reference.output);
    expect(current.calls).toBe(reference.calls);
    timings.push(current.ms);
  }
  timings.sort((a,b)=>a-b);
  return {calls:reference.calls,bytes:reference.bytes,p50:timings[24],p95:timings[47],p99:timings[49]};
}

function expectedOutput(name, original) {
  if (name !== "report") return original;
  const expected = structuredClone(original);
  const legacy = "Mar 9-Mar 15, 2026";
  const range = "2026-03-03 00:00 – 2026-03-10 00:00 UTC";
  expect(expected.body.data.range).toBe(legacy);
  expect(expected.message.embeds[0].title).toBe("📊 Weekly Analytics Report — " + legacy);
  expected.body.data.range = range;
  expected.message.embeds[0].title = "📊 Weekly Analytics Report — " + range;
  return expected;
}

async function benchmark(name,loaders) {
  const [before,after]=await Promise.all(loaders.map(load=>load()));
  const references=[];
  for (const days of [7,90,30]) {
    const base=await sample(before,days,false);
    const candidate=await sample(after,days,true);
    const expected = expectedOutput(name, base.output);
    expect(candidate.output).toEqual(expected);
    expect((await sample(after,days,false)).output).toEqual(expected);
    expect(candidate.calls).toBe({report:4,stats:5,finance:1}[name]);
    expect(candidate.calls).toBeLessThan(base.calls);
    if(days===30) references.push(base,candidate);
  }
  const trials=[];
  for(let trial=1;trial<=3;trial++){
    const pair={name,trial};
    for(const index of trial===2?[1,0]:[0,1]) {
      pair[index?"after":"before"]=await measure(index?after:before,Boolean(index),references[index]);
    }
    trials.push(pair);
  }
  return trials;
}

test("match API responses and report delivery with local PostgreSQL",async()=>{
  vi.useFakeTimers({toFake:["Date"]});
  vi.setSystemTime(new Date("2026-03-10T00:00:00Z"));
  const pool=openDatabase();
  vi.stubEnv("SUPABASE_URL","https://db.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY","fixture");
  vi.stubGlobal("fetch",transport(pool,probe));
  try {
    const results=[];
    for(const [name,loaders] of Object.entries(endpoints)) results.push(...await benchmark(name,loaders));
    writeFileSync(".wrangler/p52/measurements.json",JSON.stringify(results,null,2));
  } finally {
    await pool.end();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
