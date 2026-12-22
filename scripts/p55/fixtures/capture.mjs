import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { openDatabase } from "../../p52/tests/transport.mjs";
import { answer } from "../../p54/fixtures/database.mjs";
import { invoke, key, routes } from "../../../.wrangler/p55/before/capture.mjs";

const pool = openDatabase();
const recordings = {};
const expected = {};
async function capture(route) {
  const probe = {calls:0,authCalls:0,totalBytes:0,bytes:0,dbMs:0,events:[]};
  const query = async (url, options)=>{
    const frame = {url,method:options.method,body:options.body};
    const reply = await answer(pool,frame,probe,false);
    recordings[key(url,options)] = reply;
    return new Response(reply.text,reply);
  };
  expected[route] = await invoke(route,query);
  assert.equal(expected[route].status,200);
  if(route==="report") assert.deepEqual(probe.events,["audit","delivery"]);
  assert.equal(probe.authCalls,2);
}

try {
  for (const route of Object.keys(routes)) await capture(route);
  writeFileSync(".wrangler/p55/replay.json",JSON.stringify(recordings));
  writeFileSync(".wrangler/p55/expected.json",JSON.stringify(expected));
} finally {
  await pool.end();
}
