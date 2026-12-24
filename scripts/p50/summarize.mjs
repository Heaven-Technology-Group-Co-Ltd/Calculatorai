import {readFileSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";

const root = ".wrangler/p50/";
const runs = [1,2,3].map(index=>JSON.parse(readFileSync(root+"run"+index+".json","utf8")));
const key = entry=>entry.method+" /api/"+entry.route;
const keys = runs[0].map(key);
assert.equal(new Set(keys).size,62);
for(const run of runs) assert.deepEqual(run.map(key),keys);

function median(group,extract) {
  const timings = group.map(extract).sort((left,right)=>left-right);
  assert.ok(timings.every(Number.isFinite));
  return timings[1].toFixed(3);
}

function summarize(group) {
  const first = group[0];
  const traces = new Set(group.flatMap(entry=>entry.traces));
  const codes = new Set(group.flatMap(entry=>entry.codes));
  assert.equal(codes.size,1,key(first));
  const scaled = first.scaled ? median(group,entry=>entry.scaled.duration) : "–";
  return [key(first),first.codes[0],median(group,entry=>entry.p50),median(group,entry=>entry.p95),
    median(group,entry=>entry.delayed.duration),scaled,[...traces].join(" / ")||"–",
    first.cold.trace!==first.traces[0]?first.cold.trace:"–"];
}

const rows = keys.map((_,index)=>summarize(runs.map(run=>run[index])));
const heading = [
  "# P5.0 offline handler profile",
  "",
  "Milliseconds, median of three runs. First trace only appears when different from warm. + denotes overlapping fetches. → separates groups. – means absent. Mocks exclude provider times. 404 rows measure rejection only.",
  "",
  "|Method and path|HTTP|Warm p50|Warm p95|Delay p50|Scaled p50|Warm fetches|First trace|",
  "|---|---:|---:|---:|---:|---:|---|---|",
];
writeFileSync(root+"matrix.md",[...heading,...rows.map(row=>"|"+row.join("|")+"|")].join("\n")+"\n");
