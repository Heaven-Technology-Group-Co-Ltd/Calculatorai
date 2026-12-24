import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const dates = Array.from({length:1000},(_,index)=>new Date(Date.UTC(2026,0,1,index)).toISOString());
const format = new Intl.DateTimeFormat("en-US",{weekday:"short"});
const original = () => dates.map(stamp=>new Date(stamp).toLocaleDateString("en-US",{weekday:"short"}));
const reuse = () => dates.map(stamp=>format.format(new Date(stamp)));
assert.deepEqual(original(),reuse());

async function timed(operation) {
  const start = performance.now();
  await operation();
  return performance.now()-start;
}

const rounds = Number(readFileSync("src/lib/api-constants.ts","utf8").match(/BCRYPT_SALT_ROUNDS:\s*(\d+)/)?.[1]);
assert.equal(rounds,12);
const baseline = [],candidate = [],hash = [];
for(let trial=0;trial<11;trial++) {
  if(trial%2===0) baseline.push(await timed(original));
  candidate.push(await timed(reuse));
  if(trial%2===1) baseline.push(await timed(original));
}
for(let trial=0;trial<5;trial++) hash.push(await timed(()=>bcrypt.hash("offline-fixture",rounds)));

function median(samples) {
  return samples.sort((a,b)=>a-b)[Math.floor(samples.length/2)];
}
process.stdout.write(JSON.stringify({node:process.version,rows:dates.length,originalMs:median(baseline),
  reusedMs:median(candidate),bcryptRounds:rounds,hashMs:median(hash)})+"\n");
