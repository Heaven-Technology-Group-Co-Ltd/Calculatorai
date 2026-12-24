import test from "node:test";
import assert from "node:assert/strict";
import { Frozen, delivery, scope } from "../fixtures/clock.mjs";

test("all reporting windows share one clock and parse historical values", () => {
  assert.equal(new Frozen().toISOString(),"2026-03-10T00:00:00.000Z");
  assert.equal(Frozen.now(),new Frozen().getTime());
  assert.equal(new Frozen("2026-02-01Z").getUTCMonth(),1);
});

test("report delivery cannot reach arbitrary destinations", () => {
  assert.throws(()=>delivery("https://external.invalid",{}),/Unexpected delivery/);
  const target = "https://discord.com/api/webhooks/123/fixture";
  const recorded = scope.run({query: url=>url},()=>delivery(target,{}));
  assert.equal(recorded,target);
  assert.equal(scope.getStore(),undefined);
});

test("concurrent requests isolate their transport", async () => {
  const pairs = await Promise.all([1,2].map(index=>scope.run({index},async()=>{
    await Promise.resolve();
    return scope.getStore().index;
  })));
  assert.deepEqual(pairs,[1,2]);
});
