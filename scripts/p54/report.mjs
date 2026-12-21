import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const file = process.argv.includes("--small") ? "small" : "benchmark";
const phase = process.argv.includes("--p55-wire") ? "p55-wire" : "p54";
const rows = JSON.parse(readFileSync(".wrangler/"+phase+"/"+file+".json","utf8"));
if (phase==="p55-wire" && process.argv.includes("--append-report")) {
  assert.ok(rows.every(row=>row.route!=="report"));
  const report = JSON.parse(readFileSync(".wrangler/p55-wire/report-only.json","utf8"));
  assert.equal(report.length,126);
  assert.ok(report.every(row=>row.route==="report"));
  rows.push(...report);
}
assert.equal(rows.length,504,"Incomplete benchmark");
const key = row=>[row.route,row.trial,row.index].join("/");
const excluded = new Set(rows.filter(row=>row.failure).map(key));
function quantile(values, fraction) {
  assert.ok(values.every(Number.isFinite));
  return [...values].sort((a,b)=>a-b)[Math.ceil(values.length*fraction)-1];
}

function summarize(round) {
  assert.equal(new Set(round.map(row=>row.index)).size,round.length);
  assert.ok(round.length>0, "No matched pairs");
  const at = (key,p) => quantile(round.map(row=>row[key]),p);
  return [at("ms",.5),at("ms",.95),at("ms",.99),at("wall",.95),at("dbMs",.5),
    at("calls",.5)+at("authCalls",.5),at("totalBytes",.5)];
}

for(const route of ["formulas","stats","report","finance"]) {
  for(const arm of ["before","after"]) {
    const selected = rows.filter(row=>row.route===route && row.arm===arm);
    const measured = selected.filter(row=>row.trial>0);
    assert.equal(measured.length,60);
    const valid = measured.filter(row=>!excluded.has(key(row)));
    const trials = [1,2,3].map(trial=>summarize(valid.filter(row=>row.trial===trial)));
    const median = trials[0].map((_,i)=>quantile(trials.map(round=>round[i]),.5));
    const successes = measured.filter(row=>!row.failure);
    const pooled = ["ms","wall"].map(metric=>quantile(successes.map(row=>row[metric]),.95).toFixed(2));
    process.stdout.write([route,arm,"failed",measured.length-successes.length,"paired",valid.length,
      ...median.map(n=>Math.round(n*100)/100),
      "p95",...trials.map(round=>round[1]),"pooled successful p95",...pooled].join(" ")+"\n");
  }
}
