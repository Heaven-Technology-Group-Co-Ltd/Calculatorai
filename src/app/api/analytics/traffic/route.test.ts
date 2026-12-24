import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { TrafficFixture, view } from "./tests/traffic-fixture";

const mocks = vi.hoisted(() => ({ client: vi.fn(), gate: vi.fn() }));
vi.mock("@/lib/supabase-client", () => ({ getSupabaseAdmin: mocks.client }));
vi.mock("@/lib/admin/admin-gate", () => ({ checkAdminGate: mocks.gate }));
import { GET } from "./route";

function request(fixture: TrafficFixture) {
  mocks.client.mockReturnValue(fixture.client());
  return GET(new NextRequest("https://example.invalid/api/analytics/traffic"));
}

async function unavailable(fixture: TrafficFixture) {
  const response = await request(fixture);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    success: false, error: "Traffic analytics unavailable", code: "SERVICE_UNAVAILABLE",
  });
}

beforeEach(() => {
  mocks.client.mockReset();
  mocks.gate.mockReset().mockResolvedValue({ ok: true, user: { id: "admin", is_admin: true } });
});
afterEach(() => { vi.useRealTimers(); });

describe("traffic analytics", () => {
  it.each([10000, 10001])("the last row can change the leader at %i rows", async size => {
    const fixture = new TrafficFixture(Array.from({ length: size }, (_, i) =>
      i < 5000 ? view(i, "/a", "AU", "https://a.example") : view(i, "/b", "BR", "https://b.example")));
    const body = await (await request(fixture)).json();
    const tied = size === 10000;
    expect(body.data.totalViews).toBe(size);
    expect(body.data.topPages[0]).toEqual({path: tied ? "/a" : "/b", views: size - 5000});
    expect(body.data.geography[0].country).toBe(tied ? "AU" : "BR");
    expect(body.data.referrals[0].source).toBe(tied ? "a.example" : "b.example");
  });

  it("counts rows beyond 10,000, including unknown, with an independent oracle", async () => {
    const visits = Array.from({ length: 10000 }, (_, i) =>
      i < 6000 ? view(i, "/a", null, "") : view(i, "/b", "TH", "https://example.org/ref"));
    visits.push(view(10000, "/b", "TH", "https://example.org/other"));
    const fixture = new TrafficFixture(visits);
    fixture.pageLimit = 601;
    const response = await request(fixture);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: {
      totalViews: 10001,
      topPages: [{ path: "/a", views: 6000 }, { path: "/b", views: 4001 }],
      geography: [{ country: "unknown", views: 6000, percentage: 60 }, { country: "TH", views: 4001, percentage: 40 }],
      referrals: [{ source: "unknown", views: 6000 }, { source: "example.org", views: 4001 }],
    } });
    expect(fixture.headCalls).toBe(2);
    expect(fixture.cursors).toHaveLength(18);
    expect(fixture.cursors.at(-1)).toBe("gt." + visits[10000].id);
  });

  it("normalizes null, empty and whitespace in both rankings and retains the full denominator", async () => {
    const fixture = new TrafficFixture([
      view(1,"/z",null,null), view(2,"/a","","  "), view(3,"/z"," ",""),
      view(4,"/a","TH","https://www.example.org/a"),
    ]);
    const body = await (await request(fixture)).json();
    expect(body.data.geography).toEqual([
      { country: "unknown", views: 3, percentage: 75 }, { country: "TH", views: 1, percentage: 25 },
    ]);
    expect(body.data.referrals).toEqual([{ source: "unknown", views: 3 }, { source: "www.example.org", views: 1 }]);
    expect(body.data.topPages).toEqual([{ path: "/a", views: 2 }, { path: "/z", views: 2 }]);
    expect(body.data.geography.reduce((sum:number, entry:{percentage:number}) => sum + entry.percentage, 0)).toBe(100);
  });

  it("uses one frozen half-open UTC interval and strict ascending UUID pagination until empty", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T15:00:01.456Z"));
    const fixture = new TrafficFixture([view(1),view(2)]);
    fixture.pageLimit = 1;
    expect((await request(fixture)).status).toBe(200);
    expect(fixture.cursors).toEqual([null,"gt."+view(1).id,"gt."+view(2).id]);
    expect(fixture.requests).toHaveLength(5);
    for (const url of fixture.requests) {
      expect(url.pathname).toBe("/rest/v1/page_views");
      expect(url.searchParams.getAll("created_at")).toEqual(["gte.2026-11-22T15:00:01.456Z","lt.2026-12-22T15:00:01.456Z"]);
      if (url.searchParams.has("limit")) expect(url.searchParams.get("order")).toBe("id.asc");
    }
  });

  it("returns empty rankings for zero eligible rows", async () => {
    const response = await request(new TrafficFixture([]));
    expect(await response.json()).toEqual({success:true,data:{topPages:[], geography:[], referrals:[], totalViews:0}});
  });

  it("uses deterministic top 10/10/5 with reserved keys and no renormalization", async () => {
    const keys = ["constructor","__proto__",...Array.from({length:18},(_,i)=>String(i+10))];
    const fixture = new TrafficFixture(keys.map((key,i)=>view(i,"/"+key,key,key)));
    const body = await (await request(fixture)).json();
    expect(body.data.topPages).toHaveLength(10);
    expect(body.data.geography).toHaveLength(10);
    expect(body.data.referrals).toHaveLength(5);
    expect(body.data.geography[0]).toEqual({country:"10",views:1,percentage:5});
    const reserved = await (await request(new TrafficFixture([view(1,"/","__proto__","constructor")]))).json();
    expect(reserved.data.geography[0].country).toBe("__proto__");
    expect(reserved.data.referrals[0].source).toBe("constructor");
  });

  it.each([401,403])("blocks access before database reads on %i",async status=>{
    mocks.gate.mockResolvedValue({ok:false,failure:{status,message:"forbidden"}});
    expect((await request(new TrafficFixture([]))).status).toBe(status);
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it.each([[null,1],[1,null],[2,2],[0,0],[1,2],[50001,50001]])("rejects incomplete or changing counts %s/%s", async (before,after)=>{
    const fixture=new TrafficFixture([view(1)]);
    fixture.counts=[before,after];
    await unavailable(fixture);
    if (before===50001) expect(fixture.cursors).toHaveLength(0);
  });

  it.each(["first","last","page"])("never returns partial results after %s query error",async step=>{
    const fixture=new TrafficFixture([view(1)]);
    fixture.failCount=step==="first"?1:step==="last"?2:0;
    fixture.failPage=step==="page"?2:0;
    await unavailable(fixture);
  });

  it.each([
    [view(1),view(1)], [view(2),view(1)], [{...view(1),id:"bad"}],
    [view(1,"")], [view(1,"//bad")], [view(1,"bad")],
  ].map(visits=>({visits})))("rejects malformed rows or out-of-order UUIDs %#",async ({visits})=>{
    await unavailable(new TrafficFixture(visits));
  });

  it("stops at 128 pages including the terminal empty page",async ()=>{
    const fixture=new TrafficFixture(Array.from({length:128},(_,i)=>view(i)));
    fixture.pageLimit=1;
    await unavailable(fixture);
    expect(fixture.cursors).toHaveLength(128);
  });

  it("allows an empty sentinel on page 128", async () => {
    const fixture = new TrafficFixture(Array.from({length:127}, (_,i) => view(i)));
    fixture.pageLimit = 1;
    expect((await request(fixture)).status).toBe(200);
    expect(fixture.cursors).toHaveLength(128);
  });

  it("rejects a repeated cursor across pages", async () => {
    const fixture = new TrafficFixture([view(1), view(1)]);
    fixture.pageLimit = 1;
    await unavailable(fixture);
    expect(fixture.cursors).toHaveLength(2);
  });

  it("rejects more than 16 MiB of UTF-8 page content",async ()=>{
    const fixture=new TrafficFixture(Array.from({length:15000},(_,i)=>view(i,"/"+"ก".repeat(450))));
    await unavailable(fixture);
    expect(fixture.cursors.length).toBeLessThan(16);
  });

  it("accepts exactly 50,000 rows",async ()=>{
    const fixture=new TrafficFixture(Array.from({length:50000},(_,i)=>view(i)));
    const response=await request(fixture);
    expect((await response.json()).data.topPages).toEqual([{path:"/tools",views:50000}]);
  });

  it.each([true,false])("stops at the eight-second deadline even when ignoreAbort=%s",async ignoreAbort=>{
    vi.useFakeTimers();
    const fixture=new TrafficFixture([]);
    fixture.stall=true;
    fixture.ignoreAbort=ignoreAbort;
    const pending=unavailable(fixture);
    await vi.advanceTimersByTimeAsync(7999);
    expect(fixture.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(fixture.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
