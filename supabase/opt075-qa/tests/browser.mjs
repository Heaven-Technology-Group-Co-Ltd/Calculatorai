import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import Stripe from "stripe";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.OPT079_PLAYWRIGHT || "playwright");
const rest = process.env.OPT076_ORIGIN;
assert.match(rest, /^http:\/\/127\.0\.0\.1:\d+$/);
const failures = [];
const signing = randomBytes(32).toString("hex");
let checkout;
let dispatch;
const app = createServer((incoming, outgoing) => dispatch(incoming, outgoing));
const gateway = createServer((incoming, outgoing) => {
  if (incoming.url.startsWith("/rest/v1/")) {
    const upstream = request(rest + incoming.url.slice(8), {
      method: incoming.method, headers: incoming.headers,
    }, reply => {
      outgoing.writeHead(reply.statusCode, reply.headers);
      reply.pipe(outgoing);
    });
    upstream.on("error", () => outgoing.writeHead(502).end());
    incoming.pipe(upstream);
    return;
  }
  serveStripe(incoming, outgoing).catch(() => outgoing.writeHead(500).end());
});

async function serveStripe(incoming, outgoing) {
  if (incoming.url === "/pay") return outgoing.end("Local checkout");
  outgoing.setHeader("Content-Type", "application/json");
  if (incoming.url === "/v1/payment_intents/pi_browser") return outgoing.end('{"status":"succeeded"}');
  if (incoming.url !== "/v1/checkout/sessions") return outgoing.writeHead(404).end();
  let body = "";
  for await (const chunk of incoming) body += chunk;
  const fields = new URLSearchParams(body);
  checkout = {
    id: "cs_browser", payment_intent: "pi_browser", mode: fields.get("mode"),
    url: provider + "/pay", currency: "usd",
    amount_total: Number(fields.get("line_items[0][price_data][unit_amount]")),
    metadata: { user_id: fields.get("metadata[user_id]"), plan: fields.get("metadata[plan]") },
  };
  outgoing.end(JSON.stringify(checkout));
}

async function bind(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

const provider = await bind(gateway);
const origin = await bind(app);
const stripe = new Stripe("sk_test_local", {
  host: "127.0.0.1", port: gateway.address().port, protocol: "http", maxNetworkRetries: 0,
});
globalThis.__stripe__ = stripe;
Object.assign(process.env, {
  BETTER_AUTH_URL: origin, NEXT_PUBLIC_APP_URL: origin, BETTER_AUTH_TELEMETRY: "0",
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"), SUPABASE_URL: provider,
  SUPABASE_SERVICE_ROLE_KEY: process.env.OPT076_TOKEN, NEXT_TELEMETRY_DISABLED: "1",
  STRIPE_WEBHOOK_SECRET: signing, CALCULATORAI_NEW_CHECKOUT_ENABLED: "true",
  STRIPE_RECURRING_ENABLED: "false", NODE_ENV: "production",
});
const next = require("next")({ dev: false, hostname: "127.0.0.1", port: app.address().port });

async function deliver(id, type, object) {
  const body = JSON.stringify({ id, type, created: Math.floor(Date.now()/1000), object: "event", data: { object } });
  const response = await fetch(origin + "/api/payments/webhook", {
    method: "POST", body, redirect: "error", headers: {
      "content-type": "application/json",
      "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload: body, secret: signing }),
    },
  });
  assert.equal(response.status, 200, type);
}

async function login(browser, name) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(8000);
  await page.route("**/*", route => [origin, provider].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  page.on("response", reply => {
    if (reply.status() >= 400) failures.push(reply.status() + " " + new URL(reply.url()).pathname);
  });
  await page.goto(origin + "/dashboard");
  assert.equal(new URL(page.url()).pathname, "/login");
  await page.goto(origin + "/login?purchasePlan=monthly");
  await page.locator("#login-email").fill(name + "@example.invalid");
  await page.locator("#login-password").fill("fixture-only-079");
  await page.locator('form button[type="submit"]:visible').first().click();
  await page.waitForURL(origin + "/purchase?plan=monthly");
  process.stdout.write("PASS login " + name + "\n");
  return page;
}

async function verifyPlan(page, plan) {
  const session = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/auth/get-session");
  await page.goto(origin + "/purchase?plan=monthly");
  assert.equal((await (await session).json()).user.plan, plan);
  const monthly = page.locator("#purchase-plan-monthly");
  await monthly.waitFor({ state: "attached" });
  if (plan === "monthly") await page.locator("#purchase-plan-monthly:disabled").waitFor({ state: "attached" });
  else await page.locator("#purchase-plan-monthly:enabled:checked").waitFor({ state: "attached" });
  process.stdout.write("PASS plan " + plan + "\n");
}

async function checkDashboard(page) {
  const seen = new Set();
  page.on("response", reply => {
    const path = new URL(reply.url()).pathname;
    if (path.startsWith("/api/")) seen.add(path);
    if (reply.status() >= 400) process.stdout.write("HTTP " + reply.status() + " " + path + "\n");
  });
  page.on("pageerror", error => failures.push(error.name));
  const main = page.locator("main[id]");
  const nav = page.locator('aside button[class*="navItem"]');
  const tabs = ["overview", "analytics", "finance", "users", "settings"];
  assert.equal(await nav.count(), tabs.length);
  for (const [index, tab] of tabs.entries()) {
    await nav.nth(index).click();
    await page.waitForURL(origin + "/dashboard/" + tab);
    await page.waitForLoadState("networkidle");
    await main.waitFor();
    const markers = ["⟳", "unknown", "ARPU", "browser-member@example.invalid", "General"];
    await main.getByText(markers[index], { exact: false }).first().waitFor();
    process.stdout.write("TAB " + tab + " rendered\n");
  }
  const settings = main.locator('[class*="settingsTabs"] > button');
  assert.equal(await settings.count(), 4);
  const titles = new Set();
  for (let index = 0; index < 4; index++) {
    const changed = index === 3 ? page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/settings/webhooks") : null;
    await settings.nth(index).click();
    await changed;
    await page.waitForLoadState("networkidle");
    titles.add(await main.locator("h3").first().innerText());
  }
  process.stdout.write("TAB API " + [...seen].join(",") + "\n");
  assert.equal(titles.size, 4);
  for (const endpoint of ["stats", "finance/revenue", "analytics/traffic", "analytics/funnel",
    "analytics/sessions", "users", "settings", "settings/webhooks"]) {
    assert.ok(seen.has("/api/" + endpoint), endpoint);
  }
}

async function exercise(browser) {
  const admin = await login(browser, "browser-admin");
  await admin.goto(origin + "/dashboard");
  await admin.locator("aside").first().waitFor();
  assert.equal(new URL(admin.url()).pathname, "/dashboard");
  await checkDashboard(admin);
  await admin.close();
  const page = await login(browser, "browser-member");
  await page.goto(origin + "/dashboard");
  assert.equal(new URL(page.url()).pathname, "/");
  process.stdout.write("PASS dashboard gates\n");
  await verifyPlan(page, "free");
  await page.locator('button[class*="checkoutSubmitBtn"]').click();
  await page.waitForURL(provider + "/pay");
  assert.equal(checkout.amount_total, 999);
  assert.equal(checkout.mode, "payment");
  assert.equal(checkout.metadata.plan, "monthly");
  assert.equal(checkout.metadata.user_id, "07910000-0000-4000-8000-000000000002");
  await deliver("evt_browser", "checkout.session.completed", checkout);
  await verifyPlan(page, "monthly");
  await deliver("evt_browser_refund", "charge.refunded", {
    payment_intent: "pi_browser", refunded: true, amount: 999, amount_refunded: 999,
  });
  await verifyPlan(page, "free");
}

let browser;
try {
  await next.prepare();
  dispatch = next.getRequestHandler();
  browser = await chromium.launch({ executablePath: process.env.OPT079_CHROME });
  process.stdout.write("Chromium " + browser.version() + "\n");
  await exercise(browser);
  assert.deepEqual(failures, []);
} catch (failure) {
  process.exitCode = 1;
  process.stderr.write("FAILURE " + failure.name + " " + failure.message.slice(0, 180) + "\n");
} finally {
  await browser?.close();
  app.close();
  gateway.close();
  await next.close();
}
