import test from "node:test";
import assert from "node:assert/strict";
import { compare, schedule, tick } from "../timing.mjs";

test("supplement follows the original UTC grid without backfill", () => {
  const run = schedule("p32", Date.parse("2026-12-21T13:08:59Z"));
  assert.equal(run.count, 1763);
  assert.equal(run.start, Date.parse("2026-12-21T13:09:30Z"));
  assert.equal(schedule("p32", Date.parse("2026-12-27T16:00:00Z")).count, 0);
  assert.throws(() => schedule("other", 0));
});

test("one day, no replay of late or early slots, no alarm after final boundary", () => {
  const run = schedule("p42", 0);
  assert.equal(run.step * run.count, 86400000);
  assert.equal(tick(run, 0).record, false);
  assert.equal(tick(run, run.start + 14000).record, false);
  assert.equal(tick(run, run.start + 1439 * run.step).record, true);
  assert.deepEqual(tick(run, run.start + 86400000),
    { index: 1440, due: run.start + 86400000, record: false, next: null });
});

test("alternates readers, compares full documents and rejects bad responses", async () => {
  const calls = [];
  const readers = {
    fetch: async path => {
      calls.push(path);
      const report = { status: "operational", checks: { smtp: true } };
      return Response.json({ success: true, data: report });
    },
  };
  assert.equal((await compare(readers, 0)).equal, true);
  assert.equal((await compare(readers, 1)).equal, true);
  assert.deepEqual(calls.map(path => new URL(path).pathname), ["/rust", "/ts", "/ts", "/rust"]);
  const different = { fetch: async path => Response.json({ success:true, data:{ status:"operational", path } }) };
  assert.equal((await compare(different, 1)).equal, false);
  await assert.rejects(compare({ fetch: async () => new Response(null, { status: 503 }) }, 0));
});
