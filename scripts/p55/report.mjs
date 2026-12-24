import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function quantile(samples, fraction) {
  assert.ok(samples.length>0 && samples.every(Number.isFinite));
  return [...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*fraction)-1];
}

const read = file => JSON.parse(readFileSync(".wrangler/p55/"+file+".json","utf8"));
for(const file of ["mixed-stats","others","stats"]){
  const samples = read(file);
  for (const route of new Set(samples.map(row=>row.route))) {
    const matched = samples.filter(row=>row.route===route);
    const excluded = new Set(matched.filter(row=>row.error).map(row=>row.trial+"-"+row.index));
    for (const arm of ["before","after"]) {
      const rows = matched.filter(row=>row.arm===arm);
      assert.equal(rows.length,60);
      assert.equal(new Set(rows.map(row=>row.trial+"-"+row.index)).size,60);
      const timings = rows.filter(row=>!excluded.has(row.trial+"-"+row.index)).map(row=>row.ms);
      const percentiles = [.5,.95,.99].map(q=>quantile(timings,q).toFixed(2));
      process.stdout.write([file,route,arm,rows.filter(row=>row.error).length,timings.length,...percentiles].join(" ")+"\n");
    }
  }
}

for (const arm of ["before","after"]) {
  const rounds = [1,2,3].map(n=>read("heap-"+arm+"-"+n).slice(1).map(row=>row.usedSize));
  assert.ok(rounds.every(round=>round.length===60));
  const heap = [.5,1].map(q=>quantile(rounds.map(round=>quantile(round,q)),.5)/1048576);
  process.stdout.write([arm,"V8 MiB",...heap.map(mib=>mib.toFixed(3))].join(" ")+"\n");
}
