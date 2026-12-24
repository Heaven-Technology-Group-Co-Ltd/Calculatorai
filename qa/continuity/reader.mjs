import compiled from "../../.wrangler/continuity/target/wasm32-unknown-unknown/release/qa_reader.wasm";
import fixture from "../../backend/bench/p42/fixtures/report.json";
import { snapshot, publicReport } from "../../src/lib/status/snapshot-contract";

const wasm = new WebAssembly.Instance(compiled).exports;
const observedAt = "2026-12-01T00:00:00.123Z";
const encoded = JSON.stringify({ ...fixture, observedAt });

function rust() {
  const ptr = wasm.render();
  if (!ptr) throw new Error("Rust snapshot failure");
  return new Uint8Array(wasm.memory.buffer, ptr, wasm.length()).slice();
}

function typescript() {
  const reading = snapshot.parse(JSON.parse(encoded));
  const now = Date.parse(observedAt) + 1000;
  return JSON.stringify({ success: true, data: publicReport(reading, now, now) });
}

export default {
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/rust") return new Response(rust());
    if (path === "/ts") return new Response(typescript());
    return new Response(null, { status: 404 });
  },
};
