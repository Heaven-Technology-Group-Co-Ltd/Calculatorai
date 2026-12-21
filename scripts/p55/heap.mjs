import { createRequire } from "node:module";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import { resolve } from "node:path";
const local = createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions} = createRequire(local.resolve("wrangler"))("miniflare");
const arm = process.argv[2]??"before";
const run = Number(process.argv[3]??1);
assert.ok([1,2,3].includes(run));
assert.ok(["before","after"].includes(arm));
const reference = ".wrangler/p55/local-stats.json";
let expected = arm==="after"?JSON.parse(readFileSync(reference,"utf8")):null;
const dev = new Miniflare(await convertV4MiniflareOptions({
  modules:true,scriptPath:resolve(".wrangler/p55/"+arm+"/bundle.mjs"),
  compatibilityDate:"2026-12-02",compatibilityFlags:["nodejs_compat"],bindings:{CONTROL:"local"},
  inspectorPort:0,cf:false,host:"127.0.0.1",port:0,
}));
try {
  const address = await dev.getInspectorURL();
  address.protocol = "http:";
  const targets = await (await fetch(new URL("/json/list",address))).json();
  const target = targets.find(t=>t.title.endsWith("core:user:"));
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok,fail)=>{socket.onopen=ok; socket.onerror=fail;});
  let id=0;
  function call(method) {
    return new Promise((ok,fail)=>{
      const timer = setTimeout(()=>fail(new Error("Inspector timed out")),5000);
      socket.onmessage = event=>{
        const reading = JSON.parse(event.data);
        if(reading.id!==id) return;
        clearTimeout(timer);
        if(reading.error) fail(new Error(reading.error.message));
        else ok(reading.result);
      };
      socket.send(JSON.stringify({id:++id,method}));
    });
  }
  try {
    const rows = [await call("Runtime.getHeapUsage")];
    for(let index=0;index<60;index++){
      const reply = await dev.dispatchFetch("http://localhost/stats",{headers:{Authorization:"Bearer local"}});
      const {document,status} = await reply.json();
      assert.equal(status,200);
      if (!expected) {
        expected = document;
        writeFileSync(reference,JSON.stringify(document));
      }
      assert.deepEqual(document,expected);
      rows.push(await call("Runtime.getHeapUsage"));
    }
    writeFileSync(".wrangler/p55/heap-"+arm+"-"+run+".json",JSON.stringify(rows));
    const used = rows.slice(1).map(row=>row.usedSize).sort((a,b)=>a-b);
    process.stdout.write(JSON.stringify({arm,initial:rows[0].usedSize,median:used[29],max:used[59],
      last:rows.at(-1).usedSize})+"\n");
  } finally {socket.close()}
}finally{await dev.dispose()}
