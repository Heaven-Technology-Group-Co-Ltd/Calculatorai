import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST, GET } from "@/app/api/analytics/report/route";

const admin = "07600000-0000-4000-8000-000000000001";
const selected = "07600000-0000-4000-8000-000000000002";
const unknown = "07600000-0000-4000-8000-000000000099";
const identity = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: {} }));
vi.mock("@/lib/auth-session", () => ({ getSessionFromRequest: identity }));

const local = process.env.OPT076_ORIGIN;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(local ?? "")) throw new Error("Loopback required");
const network = globalThis.fetch;
const requests = [];
const deliveries = [];
let deliveryStatus;

async function transport(target, options = {}) {
  const url = new URL(target instanceof Request ? target.url : target);
  if (url.origin === "https://discord.com") {
    deliveries.push({ path: url.pathname, message: JSON.parse(options.body) });
    return new Response(null, { status: deliveryStatus });
  }
  if (url.origin !== local || !url.pathname.startsWith("/rest/v1/")) throw new Error("Unexpected origin");
  url.pathname = url.pathname.slice("/rest/v1".length);
  requests.push([options.method, url.pathname, url.searchParams.get("select")]);
  return network(url, { ...options, redirect: "error" });
}

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", local);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", process.env.OPT076_TOKEN);
  vi.stubGlobal("fetch", transport);
  identity.mockResolvedValue({ user: { id: admin }, createdAt: new Date() });
  requests.length = deliveries.length = 0;
  deliveryStatus = 204;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const endpoint = "http://localhost/api/analytics/report";
function send(body) {
  return POST(new NextRequest(endpoint, { method: "POST", body: JSON.stringify(body) }));
}
const variants = [false,true].flatMap(p52 => [false,true].map(p53 => ({ p52, p53 })));

it.each(variants)("weekly delivery P52=$p52 P53=$p53", async ({ p52, p53 }) => {
  vi.stubEnv("P52_REPORTING_RPC", String(p52));
  vi.stubEnv("P53_ADMIN_STATE_RPC", String(p53));
  const response = await send({ webhook_id: selected });
  expect(response.status).toBe(200);
  const receipt = await response.json();
  expect(receipt.data.sent).toBe(true);
  expect(deliveries).toHaveLength(1);
  expect(deliveries[0].path).toBe("/api/webhooks/2/selected");
  const embed = deliveries[0].message.embeds[0];
  expect(embed.title).toContain(receipt.data.range);
  expect(embed.fields.map(field => field.value)).toEqual([
    "+1 new · 1 total · 1 online", "area (1 uses)", "2 (+100% WoW)", ":flag_th: TH (100%)",
  ]);
  const paths = requests.map(([,path]) => path);
  expect(paths.includes("/rpc/p53_admin_state")).toBe(p53);
  expect(paths.includes("/user_session_revocations")).toBe(!p53);
  expect(paths.includes("/rpc/consume_rate_limit")).toBe(true);
  expect(paths.includes("/rpc/p52_weekly_counts")).toBe(p52);
  const counts = requests.filter(([verb]) => verb === "HEAD");
  expect(counts).toEqual(p52 ? [] : ["/users","/users","/page_views","/page_views"].map(path => ["HEAD",path,"id"]));
  expect((await send({})).status).toBe(200);
  expect((await send({ webhook_id: unknown })).status).toBe(200);
  expect(deliveries.slice(1).map(entry => entry.path)).toEqual(Array(2).fill("/api/webhooks/1/default"));
  const history = await GET(new NextRequest(endpoint));
  expect((await history.json()).data.lastSent).toBeTruthy();
});

it.each(variants)("weekly rejection P52=$p52 P53=$p53", async ({ p52, p53 }) => {
  vi.stubEnv("P52_REPORTING_RPC", String(p52));
  vi.stubEnv("P53_ADMIN_STATE_RPC", String(p53));
  for (const webhook_id of [1,"1",null,"broken"]) {
    expect((await send({ webhook_id })).status).toBe(422);
  }
  identity.mockResolvedValueOnce(null);
  expect((await send({ webhook_id: selected })).status).toBe(401);
  identity.mockResolvedValueOnce({ user: { id: admin, impersonatedBy: admin }, createdAt: new Date() });
  expect((await send({ webhook_id: selected })).status).toBe(403);
  expect(requests.some(([,path]) => ["/discord_webhooks","/admin_audit_log"].includes(path))).toBe(false);
  expect(deliveries).toHaveLength(0);
  deliveryStatus = 503;
  expect((await send({ webhook_id: selected })).status).toBe(500);
  expect(deliveries).toHaveLength(1);
  expect(requests.some(([verb,path]) => verb === "DELETE" && path === "/admin_audit_log")).toBe(true);
});

it("settings POST and PUT persist masked webhook names via local PostgREST", async () => {
  const { POST: create } = await import("@/app/api/settings/webhooks/route");
  const { PUT: edit } = await import("@/app/api/settings/webhooks/[id]/route");
  const path = "http://localhost/api/settings/webhooks";
  const url = "https://discord.com/api/webhooks/77/synthetic-token";
  const created = await create(new NextRequest(path, {
    method: "POST", body: JSON.stringify({ name: "First", url, event_type: "custom" }),
  }));
  expect(created.status).toBe(200);
  const webhook = (await created.json()).data;
  expect(webhook.name).toBe("First");
  expect(webhook.url).not.toContain("synthetic-token");
  const changed = await edit(new NextRequest(path + "/" + webhook.id, {
    method: "PUT", body: JSON.stringify({ name: "Second" }),
  }), { params: Promise.resolve({ id: webhook.id }) });
  expect(changed.status).toBe(200);
  const edited = (await changed.json()).data;
  expect(edited.name).toBe("Second");
  expect(Date.parse(edited.updated_at)).toBeGreaterThan(0);
  expect(edited.url).not.toContain("synthetic-token");
  expect(deliveries).toHaveLength(0);
});

it("recovers a checkout interrupted after user update under concurrent redelivery", async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_local");
  const checkout = {
    id: "evt_replay", created: 1700000000, type: "checkout.session.completed",
    data: { object: { id: "cs_replay", payment_intent: "pi_local", amount_total: 7999,
      currency: "usd", metadata: { user_id: admin, plan: "yearly" } } },
  };
  vi.doMock("@/lib/stripe", () => ({ getStripe: () => ({
    webhooks: { constructEventAsync: async () => checkout },
    paymentIntents: { retrieve: async () => ({ status: "succeeded" }) },
  }) }));
  const { POST: receive } = await import("@/app/api/payments/webhook/route");
  const deliver = () => receive(new NextRequest("http://localhost/api/payments/webhook", {
    method: "POST", headers: { "stripe-signature": "local" }, body: "{}",
  }));
  const replies = await Promise.all(Array.from({ length: 6 }, deliver));
  const receipts = await Promise.all(replies.map(reply => reply.json()));
  expect(replies.every(reply => [200, 503].includes(reply.status))).toBe(true);
  expect(receipts.filter(receipt => receipt.received && !receipt.duplicate)).toHaveLength(1);
  expect(await (await deliver()).json()).toMatchObject({ received: true, duplicate: true });
  expect(requests.filter(([verb,path]) => verb === "POST" && path === "/rpc/stripe_apply_event")).toHaveLength(1);
  expect(deliveries).toHaveLength(0);
});
