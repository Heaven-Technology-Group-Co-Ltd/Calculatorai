import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {setTimeout as pause} from "node:timers/promises";

const expected = JSON.parse(readFileSync(".wrangler/p55/expected.json","utf8"));
const headers = {Authorization:"Bearer "+process.env.P55_CONTROL};
assert.match(headers.Authorization,/^Bearer [A-F0-9]{64}$/);
const rows = [];
const arms = ["before","after"];
const requested = process.argv[2] ?? "pilot";
const checks = {stats:7,finance:3,formulas:3,report:9};

async function request(arm,route,mode) {
  const endpoint = "https://calculatorai-qa-p55-"+arm+".fzaza555gg.workers.dev/"+route+"?"+mode;
  const start = performance.now();
  const response = await fetch(endpoint,{headers,redirect:"error",signal:AbortSignal.timeout(10000)});
  const body = await response.text();
  const ms = performance.now()-start;
  const stamp = new Date(response.headers.get("date")).toISOString();
  const colo = response.headers.get("cf-ray")?.split("-").at(-1);
  if (!response.ok) return {stamp,colo,ms,error:body.match(/error code: (\d+)/)?.[1]??response.status};
  const reading = JSON.parse(body);
  assert.equal(reading.probe.unknown,0);
  assert.equal(reading.status,{valid:200,invalid:401,demoted:403}[mode]);
  assert.equal(reading.probe.calls,mode==="valid"?checks[route]:mode==="invalid"?1:2);
  if(mode==="valid") assert.deepEqual(reading.document,expected[route].document);
  return {stamp,colo,ms,heap:reading.after.heapUsed,rss:reading.after.rss};
}

async function run(route,trial,count) {
  for(let index=0;index<count;index++) {
    for(const arm of (index+trial)%2 ? arms : [...arms].reverse()) {
      const sample = await request(arm,route,"valid");
      rows.push({route,arm,trial,index,...sample});
      await pause(150);
    }
    if(rows.slice(-10).filter(row=>row.error).length>=5) throw new Error("Repeated edge failures");
  }
  process.stdout.write([route,trial,rows.length,rows.at(-1).stamp].join(" ")+"\n");
}

async function pilot() {
  for(const route of Object.keys(expected)) {
    for(const mode of ["invalid","demoted","valid"]) {
      for(const arm of arms) {
        const sample = await request(arm,route,mode);
        assert.ok(!sample.error,JSON.stringify({arm,route,mode,sample}));
        rows.push({route,arm,mode,...sample});
      }
    }
  }
}

assert.ok(["pilot","stats","others"].includes(requested));
try {
  if(requested==="pilot") await pilot();
  else {
    const routes = requested==="stats"?["stats"]:["finance","formulas","report"];
    for(const route of routes) for(let trial=1;trial<=3;trial++) await run(route,trial,20);
  }
} finally {
  writeFileSync(".wrangler/p55/"+requested+".json",JSON.stringify(rows));
}
