import { createServer } from "node:http";
import { publicReport, snapshot } from "../../../src/lib/status/snapshot-contract";
import fixture from "./fixtures/report.json";

function refresh() {
  return snapshot.parse({ ...fixture, observedAt: new Date().toISOString() });
}

let current = refresh();
setInterval(() => { current = refresh(); }, 60_000);
createServer((request, response) => {
  if (request.method !== "GET" || request.url !== "/api/status") {
    response.writeHead(404).end();
    return;
  }
  const start = performance.now();
  const now = Date.now();
  const body = JSON.stringify({ success: true, data: publicReport(current, Date.now(), now) });
  response.writeHead(200, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    "Server-Timing": `handler;dur=${(performance.now() - start).toFixed(3)}`,
  }).end(body);
}).listen(18422, "127.0.0.1");
