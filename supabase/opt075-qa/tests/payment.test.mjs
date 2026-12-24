import { it, expect, vi } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import Stripe from "stripe";

const member = "07900000-0000-4000-8000-000000000001";
const email = "member@example.invalid";
const local = process.env.OPT076_ORIGIN;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(local ?? "")) throw new Error("Loopback required");
const network = globalThis.fetch;
const signing = randomBytes(32).toString("hex");

async function rest(target, options) {
  const url = new URL(target instanceof Request ? target.url : target);
  if (url.origin !== local || !url.pathname.startsWith("/rest/v1/")) throw new Error("Outside disposable REST");
  url.pathname = url.pathname.slice("/rest/v1".length);
  const reply = await network(url, { ...options, redirect: "error" });
  if (!reply.ok && reply.status !== 406) console.warn("REST failure", url.pathname,reply.status,(await reply.clone().json()).code);
  return reply;
}

async function listen(routes) {
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const request = new NextRequest("http://127.0.0.1:" + server.address().port + incoming.url, {
        headers: incoming.headers, method: incoming.method,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      });
      const reply = await routes[request.nextUrl.pathname](request);
      outgoing.writeHead(reply.status, { "content-type":"application/json", "set-cookie": reply.headers.getSetCookie() });
      outgoing.end(await reply.text());
    } catch (failure) {
      console.error("Local route failure", failure.name);
      outgoing.writeHead(500).end();
    }
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  return server;
}

it("authenticates, buys, refunds and recovers a reviewed checkout over local HTTP", async () => {
  const routes = {};
  const server = await listen(routes);
  const origin = "http://127.0.0.1:" + server.address().port;
  const stripe = new Stripe("sk_test_local", { host:"127.0.0.1", port:server.address().port, protocol:"http", maxNetworkRetries:0 });
  const sessions = [];
  let attempts = 0;
  routes["/v1/checkout/sessions"] = async request => {
    const fields = new URLSearchParams(await request.text());
    const key = sessions.length ? "recovered" : "first";
    const session = { id:"cs_"+key, url:origin+"/pay", payment_intent:"pi_"+key, mode:fields.get("mode"),
      amount_total:Number(fields.get("line_items[0][price_data][unit_amount]")), currency:"usd",
      metadata:{ user_id:fields.get("metadata[user_id]"), plan:fields.get("metadata[plan]") } };
    sessions.push(session);
    return Response.json(session);
  };
  routes["/v1/payment_intents/pi_first"] = () => Response.json({ status:"succeeded" });
  routes["/v1/payment_intents/pi_recovered"] = () => ++attempts === 1
    ? Response.json({ error:{ message:"injected interruption" } },{ status:503 })
    : Response.json({ status:"succeeded" });
  try {
    for (const [name, setting] of Object.entries({
      SUPABASE_URL:local, SUPABASE_SERVICE_ROLE_KEY:process.env.OPT076_TOKEN,
      BETTER_AUTH_URL:origin, NEXT_PUBLIC_APP_URL:origin, BETTER_AUTH_SECRET:randomBytes(32).toString("hex"),
      CALCULATORAI_NEW_CHECKOUT_ENABLED:"true", STRIPE_RECURRING_ENABLED:"false", STRIPE_WEBHOOK_SECRET:signing,
      BETTER_AUTH_TELEMETRY:"0",
    })) vi.stubEnv(name, setting);
    vi.stubGlobal("fetch",rest);
    vi.doMock("@/lib/stripe", () => ({ getStripe: () => stripe }));
    const auth = await import("@/app/api/auth/[...all]/route");
    routes["/api/auth/sign-in/email"] = auth.POST;
    routes["/api/auth/get-session"] = auth.GET;
    routes["/api/payments/create-checkout-session"] = (await import("@/app/api/payments/create-checkout-session/route")).POST;
    routes["/api/payments/webhook"] = (await import("@/app/api/payments/webhook/route")).POST;
    let cookie = "";
    const post = (path,body,headers={}) => network(origin + path, { method:"POST", redirect:"error",
      headers:{ origin, cookie, "content-type":"application/json", ...headers }, body:JSON.stringify(body) });
    const denied = await post("/api/auth/sign-in/email",{ email,password:"incorrect-fixture" });
    expect(denied.status,"invalid login").toBe(401);
    expect(denied.headers.has("set-cookie")).toBe(false);
    const login = await post("/api/auth/sign-in/email",{ email,password:"fixture-only-079" });
    expect(login.status,"login").toBe(200);
    cookie = login.headers.getSetCookie().map(entry => entry.split(";")[0]).join("; ");
    expect(Boolean(cookie)).toBe(true);
    const check = async plan => {
      const reply = await network(origin+"/api/auth/get-session",{ headers:{ cookie }, redirect:"error" });
      expect(reply.status,"session").toBe(200);
      const session = await reply.json();
      expect(session?.user?.id).toBe(member);
      expect(session.user.plan).toBe(plan);
    };
    const buy = () => post("/api/payments/create-checkout-session",{ planId:"monthly", successUrl:origin+"/ok", cancelUrl:origin+"/cancel" });
    const send = (event,secret=signing) => post("/api/payments/webhook",event,{
      "stripe-signature":stripe.webhooks.generateTestHeaderString({ payload:JSON.stringify(event),secret }),
    });
    const event = (id,created,type,object) => ({ id, created, type, object:"event", data:{ object } });
    const kind = "checkout.session.completed";
    await check("free");
    expect((await buy()).status,"checkout").toBe(200);
    expect(sessions[0]).toMatchObject({ mode:"payment", amount_total:999, metadata:{ user_id:member,plan:"monthly" } });
    const first = event("evt_first",1700000000,kind,sessions[0]);
    expect((await send(first,"wrong")).status,"signature").toBe(400);
    await check("free");
    expect((await send(first)).status,"grant").toBe(200);
    await check("monthly");
    expect((await buy()).status,"duplicate plan").toBe(409);
    const refund = event("evt_refund",1700000010,"charge.refunded",{ payment_intent:"pi_first",refunded:true,amount:999,amount_refunded:999 });
    expect((await send(refund)).status,"refund").toBe(200);
    await check("free");
    expect((await (await send(first)).json()).duplicate).toBe(true);
    await check("free");
    expect((await buy()).status,"repurchase").toBe(200);
    const retry = event("evt_old",1700000020,kind,sessions[1]);
    expect((await send(retry)).status,"injected failure").toBe(500);
    await check("free");
    expect((await send(retry)).status,"recovery").toBe(200);
    expect((await (await send(retry)).json()).duplicate).toBe(true);
    expect((await (await send(refund)).json()).duplicate).toBe(true);
    expect(attempts).toBe(2);
    await check("monthly");
    routes["/api/auth/sign-out"] = auth.POST;
    expect((await post("/api/auth/sign-out",{})).status,"logout").toBe(200);
    const expired = await network(origin+"/api/auth/get-session",{ headers:{ cookie }, redirect:"error" });
    expect(await expired.json() === null,"old cookie after logout").toBe(true);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
},20000);
