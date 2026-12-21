import { createRequire } from "node:module";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { openDatabase } from "../p52/tests/transport.mjs";
import { answer } from "./fixtures/database.mjs";

const WebSocket = createRequire(resolve(".wrangler/p52/package.json"))("ws");
const pool = openDatabase();
const phase = process.env.P55_WIRE === "1" ? "p55-wire" : "p54";
const reportOnly = phase === "p55-wire" && process.argv.includes("--report-only");
const routes = reportOnly ? ["report"] : ["formulas","finance","stats","report"];
const arms = ["before","after"];
const control = phase === "p54" ? process.env.P54_CONTROL : process.env.P55_CONTROL;
assert.match(control ?? "",/^[A-F0-9]{64}$/);
const rounds = process.env.P54_FULL === "1" ? 3 : 0;
const samples = [];
const serial = process.env.P54_SERIAL === "1";
const small = process.env.P54_SMALL === "1";

function invoke(arm, route, mode="valid") {
  const probe = {calls:0,bytes:0,authCalls:0,dbMs:0,totalBytes:0,events:[]};
  const url = "wss://calculatorai-qa-"+phase+"-"+arm+".fzaza555gg.workers.dev/"+route+"?"+mode;
  const socket = new WebSocket(url,{headers:{Authorization:"Bearer "+control}, handshakeTimeout:10000});
  const start = performance.now();
  return new Promise((accept,reject)=>{
    const timeout = setTimeout(()=>socket.terminate(),25000);
    socket.on("error", reject);
    socket.on("close",(code,reason)=>{
      clearTimeout(timeout);
      reject(new Error([arm,route,mode,code,reason,probe.authCalls,probe.calls].join(" ")));
    });
    socket.on("message", async bytes=>{
      try {
        const frame = JSON.parse(bytes);
        if (!frame.done) {
          const reply = await answer(pool,frame,probe,mode==="demoted");
          socket.send(JSON.stringify(reply));
          return;
        }
        accept({...frame,...probe,wall:performance.now()-start});
      } catch (failure) {
        reject(failure);
        socket.terminate();
      }
    });
  });
}

function validate(reading, arm, route, mode) {
  const expected = {valid:200,demoted:403,invalid:401}[mode];
  assert.equal(reading.status,expected,arm+" "+route+" "+mode+" "+JSON.stringify(reading.document).slice(0,150));
  assert.equal(reading.authCalls,mode==="invalid"?1:arm==="before"?4:2);
  const queries = {formulas:[1,1],finance:[small?3:6,1],stats:[small?8:11,5],report:[7,4]};
  assert.equal(reading.calls, mode==="valid"?queries[route][arms.indexOf(arm)]:0);
  assert.deepEqual(reading.events,mode==="valid" && route==="report"?["audit","delivery"]:[]);
}

async function paired(route, trial, index, mode="valid") {
  const readings = {};
  const order = (trial+index+routes.indexOf(route))%2 ? [...arms].reverse() : arms;
  for(const arm of order) {
    const reading = await invoke(arm,route,mode).catch(failure=>{
      if (!trial || !failure.message.includes(" valid 1006 ")) throw failure;
      return {failure:failure.message};
    });
    if (reading.failure) {
      readings[arm] = reading;
      continue;
    }
    validate(reading,arm,route,mode);
    readings[arm] = reading;
  }
  if (!readings.before.failure && !readings.after.failure) {
    assert.deepEqual(readings.before.document,readings.after.document);
    assert.deepEqual(readings.before.message,readings.after.message);
  }
  for(const arm of arms) {
    const {ms,wall,calls,authCalls,dbMs,totalBytes,failure} = readings[arm];
    samples.push({trial,index,mode,route,arm,ms,wall,calls,authCalls,dbMs,totalBytes,failure});
  }
}

async function run(route) {
  for (const mode of ["valid","demoted","invalid"]) {
    await paired(route,0,0,mode);
    process.stdout.write(route+" "+mode+" ok\n");
  }
  for(let trial=1;trial<=rounds;trial++){
    for(let index=0;index<20;index++) await paired(route,trial,index);
    process.stdout.write(route+" "+trial+" complete\n");
  }
}

async function execute() {
  if (!serial) return Promise.allSettled(routes.map(run));
  const outcomes = [];
  for (const route of routes) outcomes.push(...await Promise.allSettled([run(route)]));
  return outcomes;
}

try {
  const outcomes = await execute();
  for(const outcome of outcomes) if(outcome.status==="rejected") console.error(String(outcome.reason).slice(0,350));
  assert.ok(outcomes.every(outcome=>outcome.status==="fulfilled"));
} finally {
  const filename = reportOnly ? "report-only" : !rounds ? "pilot" : small ? "small" : serial ? "benchmark" : "parallel";
  writeFileSync(".wrangler/"+phase+"/"+filename+".json",JSON.stringify(samples));
  await pool.end();
}
