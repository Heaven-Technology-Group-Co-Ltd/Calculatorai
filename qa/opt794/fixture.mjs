// OPT-07.9.4 disposable synthetic fixture + independent metric oracle.
export const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR, TZ = 7 * HOUR;
const ADMIN = "07940000-0000-4000-8000-000000000001";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/159 Safari/537.36";
const MOBILE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1";
const TABLET = "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1";

// Explicit +07:00 wall time for one instant. The database stores the instant, not the text.
export const bangkok = (ms) => new Date(ms + TZ).toISOString().replace("Z", "+07:00");
const quote = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const stamp = (ms) => quote(bangkok(ms));

export function makeFixture(now) {
  const users = [
    { id: ADMIN, email: "opt794-admin@example.invalid", name: "QA Range Admin", admin: true, plan: "enterprise", created: now - 180 * DAY, active: now - MIN },
    { id: "07940000-0000-4000-8000-000000000002", email: "opt794-target@example.invalid", name: "QA Range Target", plan: "free", created: now - 2 * HOUR, active: now - MIN },
    { id: "07940000-0000-4000-8000-000000000003", email: "opt794-basic@example.invalid", name: "QA Range Basic", plan: "basic", created: now - 1 * DAY, active: now - 6 * DAY },
    { id: "07940000-0000-4000-8000-000000000004", email: "opt794-pro@example.invalid", name: "QA Range Pro", plan: "pro", created: now - 2 * DAY, active: now - 20 * DAY },
    { id: "07940000-0000-4000-8000-000000000005", email: "opt794-free-40@example.invalid", name: "QA Range Free 40", plan: "free", created: now - 3 * DAY, active: now - 40 * DAY },
    { id: "07940000-0000-4000-8000-000000000006", email: "opt794-free-100@example.invalid", name: "QA Range Free 100", plan: "free", created: now - 4 * DAY, active: now - 100 * DAY },
    { id: "07940000-0000-4000-8000-000000000007", email: "opt794-edge7-in@example.invalid", name: "QA Edge 7 In", plan: "monthly", created: now - 5 * DAY, active: now - 7 * DAY + SEC },
    { id: "07940000-0000-4000-8000-000000000008", email: "opt794-edge7-out@example.invalid", name: "QA Edge 7 Out", plan: "lifetime", created: now - 6 * DAY, active: now - 7 * DAY - SEC },
    { id: "07940000-0000-4000-8000-000000000009", email: "opt794-edge30-in@example.invalid", name: "QA Edge 30 In", plan: "pro", created: now - 7 * DAY, active: now - 30 * DAY + SEC },
    { id: "07940000-0000-4000-8000-000000000010", email: "opt794-edge30-out@example.invalid", name: "QA Edge 30 Out", plan: "basic", created: now - 8 * DAY, active: now - 30 * DAY - SEC },
    { id: "07940000-0000-4000-8000-000000000011", email: "opt794-edge90-in@example.invalid", name: "QA Edge 90 In", plan: "free", created: now - 9 * DAY, active: now - 90 * DAY + SEC },
    { id: "07940000-0000-4000-8000-000000000012", email: "opt794-edge90-out@example.invalid", name: "QA Edge 90 Out", plan: "free", created: now - 10 * DAY, active: now - 90 * DAY - SEC },
  ];

  // A Bangkok-local month start after UTC midnight belongs to the previous UTC month.
  const local = new Date(now + TZ);
  let monthEdge = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1, 0, 30) - TZ;
  if (monthEdge > now - MIN) monthEdge = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1, 0, 30) - TZ;
  const payments = [
    { key: "base7a", cents: 1000, status: "succeeded", ts: now - 1 * DAY },
    { key: "base7b", cents: 2000, status: "succeeded", ts: now - 6 * DAY },
    { key: "base30a", cents: 4000, status: "succeeded", ts: now - 8 * DAY },
    { key: "base30b", cents: 8000, status: "succeeded", ts: now - 29 * DAY },
    { key: "base90a", cents: 16000, status: "succeeded", ts: now - 31 * DAY },
    { key: "base90b", cents: 32000, status: "succeeded", ts: now - 89 * DAY },
    { key: "failed", cents: 9999, status: "failed", ts: now - HOUR },
    { key: "pending", cents: 1200, status: "pending", ts: now - 2 * HOUR },
    { key: "edge7in", cents: 111, status: "succeeded", ts: now - 7 * DAY + SEC },
    { key: "edge7out", cents: 222, status: "succeeded", ts: now - 7 * DAY - SEC },
    { key: "edge30in", cents: 333, status: "partially_refunded", ts: now - 30 * DAY + SEC },
    { key: "edge30out", cents: 444, status: "refunded", ts: now - 30 * DAY - SEC },
    { key: "edge90in", cents: 555, status: "succeeded", ts: now - 90 * DAY + SEC },
    { key: "edge90out", cents: 666, status: "succeeded", ts: now - 90 * DAY - SEC },
    { key: "monthEdge", cents: 777, status: "succeeded", ts: monthEdge },
  ].map((payment, index) => ({ ...payment, sessionId: "opt794_pay_" + String(index + 1).padStart(2, "0"), intentId: "opt794_pi_" + String(index + 1).padStart(2, "0") }));

  const refunds = [
    { key: "r01", status: "processed", ts: now - 1 * DAY },
    { key: "r02", status: "processed", ts: now - 6 * DAY },
    { key: "r03", status: "requested", ts: now - HOUR },
    { key: "r04", status: "processed", ts: now - 8 * DAY },
    { key: "r05", status: "processed", ts: now - 31 * DAY },
    { key: "r06", status: "processed", ts: now - 7 * DAY + SEC },
    { key: "r07", status: "processed", ts: now - 7 * DAY - SEC },
    { key: "r08", status: "processed", ts: now - 30 * DAY + SEC },
    { key: "r09", status: "processed", ts: now - 30 * DAY - SEC },
    { key: "r10", status: "processed", ts: now - 90 * DAY + SEC },
    { key: "r11", status: "processed", ts: now - 90 * DAY - SEC },
    { key: "r12", status: "failed", ts: now - HOUR },
  ].map((refund, index) => ({ ...refund, id: "07940000-0000-4000-8000-" + String(201 + index).padStart(12, "0") }));

  const pageViews = [
    { session: "sA", path: "/", country: "Thailand", referrer: "https://www.google.com/search?q=range", ua: DESKTOP, ts: now - 6 * MIN },
    { session: "sA", path: "/formulas", country: "Thailand", referrer: "https://www.google.com/search?q=range", ua: DESKTOP, ts: now - 4 * MIN },
    { session: "sB", path: "/pricing", country: "Thailand", referrer: null, ua: MOBILE, ts: now - 90 * MIN },
    { session: "sC", path: "/", country: "Japan", referrer: "https://www.bing.com/search?q=range", ua: TABLET, ts: now - 12 * MIN },
    { session: "sC", path: "/formulas", country: "Japan", referrer: "https://www.bing.com/search?q=range", ua: TABLET, ts: now - 11 * MIN },
    { session: "sC", path: "/formulas", country: "Japan", referrer: "https://www.bing.com/search?q=range", ua: TABLET, ts: now - 10 * MIN },
    { session: "sD", path: "/about", country: null, referrer: null, ua: MOBILE, ts: now - 1 * DAY },
    { session: null, path: "/", country: "Thailand", referrer: null, ua: DESKTOP, ts: now - 30 * SEC },
    { session: "v7-in", path: "/formulas", country: "Thailand", referrer: "https://www.bing.com/search?q=range", ua: MOBILE, ts: now - 7 * DAY + SEC },
    { session: "v7-out", path: "/about", country: "Japan", referrer: null, ua: TABLET, ts: now - 7 * DAY - SEC },
    { session: "v30-in", path: "/pricing", country: "Thailand", referrer: "https://www.google.com/search?q=range", ua: DESKTOP, ts: now - 30 * DAY + SEC },
    { session: "v30-out", path: "/outside-30", country: "Outside30", referrer: "https://outside-30.invalid", ua: TABLET, ts: now - 30 * DAY - SEC },
    { session: "v90-in", path: "/outside-90", country: "Outside90", referrer: "https://outside-90.invalid", ua: DESKTOP, ts: now - 90 * DAY + SEC },
    { session: "v90-out", path: "/outside-90", country: "Outside90", referrer: "https://outside-90.invalid", ua: MOBILE, ts: now - 90 * DAY - SEC },
  ];

  const formulas = [
    { session: "sA", formula: "geo_circle", ts: now - 5 * MIN },
    { session: "sA", formula: "geo_circle", ts: now - 5 * MIN + SEC },
    { session: "sC", formula: "geo_circle", ts: now - 9 * MIN },
    { session: "v7-in", formula: "geo_circle", ts: now - 7 * DAY + SEC },
    { session: null, formula: "geo_circle", ts: now - 29 * SEC },
    { session: "sA", formula: "pyth_c", ts: now - 5 * MIN },
    { session: "sC", formula: "pyth_c", ts: now - 9 * MIN },
    { session: "v7-in", formula: "pyth_c", ts: now - 7 * DAY + SEC },
    { session: "sA", formula: "trig_sin", ts: now - 3 * MIN },
    { session: "sC", formula: "trig_sin", ts: now - 9 * MIN },
    { session: "sA", formula: "deriv_power", ts: now - 3 * MIN },
    { session: null, formula: "biz_compound_interest", ts: now - 28 * SEC },
    { session: "v7-out", formula: "geo_circle", ts: now - 7 * DAY - SEC },
    { session: "v30-in", formula: "trig_sin", ts: now - 30 * DAY + SEC },
    { session: "v30-out", formula: "geo_circle", ts: now - 30 * DAY - SEC },
    { session: "v90-in", formula: "geo_circle", ts: now - 90 * DAY + SEC },
    { session: "v90-out", formula: "geo_circle", ts: now - 90 * DAY - SEC },
  ];

  const sql = [
    "BEGIN;",
    "DELETE FROM public.refunds; DELETE FROM public.invoices; DELETE FROM public.payments; DELETE FROM public.formula_usage; DELETE FROM public.page_views; DELETE FROM public.users WHERE id <> " + quote(ADMIN) + ";",
    "INSERT INTO public.users (id,email,email_verified,name,is_admin,is_banned,plan,created_at,last_active_at) VALUES " + users.map(u => "(" + [quote(u.id), quote(u.email), stamp(u.created), quote(u.name), u.admin ? "TRUE" : "FALSE", "FALSE", quote(u.plan), stamp(u.created), stamp(u.active)].join(",") + ")").join(",") + " ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email,email_verified=EXCLUDED.email_verified,name=EXCLUDED.name,is_admin=EXCLUDED.is_admin,is_banned=EXCLUDED.is_banned,plan=EXCLUDED.plan,created_at=EXCLUDED.created_at,last_active_at=EXCLUDED.last_active_at;",
    "INSERT INTO public.accounts(type,provider,provider_account_id,user_id,password) SELECT 'credential','credential',id::text,id,crypt('opt794-fixture-pass',gen_salt('bf',6)) FROM public.users WHERE id=" + quote(ADMIN) + " AND NOT EXISTS (SELECT 1 FROM public.accounts WHERE user_id=" + quote(ADMIN) + ");",
    "INSERT INTO public.payments(stripe_session_id,stripe_payment_intent_id,amount_cents,currency,status,created_at,updated_at) VALUES " + payments.map(p => "(" + [quote(p.sessionId), quote(p.intentId), p.cents, "'usd'", quote(p.status), stamp(p.ts), stamp(p.ts)].join(",") + ")").join(",") + ";",
    "INSERT INTO public.invoices(id,user_id,amount_cents,status,stripe_invoice_id,created_at,paid_at) VALUES (" + [quote("07940000-0000-4000-8000-000000000101"), quote(users[1].id), 100000, "'paid'", "'opt794_inv_01'", stamp(now - DAY), stamp(now - DAY)].join(",") + ");",
    "INSERT INTO public.refunds(id,invoice_id,amount_cents,reason,status,created_at,processed_at) VALUES " + refunds.map(r => "(" + [quote(r.id), quote("07940000-0000-4000-8000-000000000101"), 100, "'range fixture'", quote(r.status), stamp(r.ts), r.status === "processed" ? stamp(r.ts) : "NULL"].join(",") + ")").join(",") + ";",
    "INSERT INTO public.page_views(path,session_id,referrer,user_agent,country,created_at) VALUES " + pageViews.map(v => "(" + [quote(v.path), v.session === null ? "NULL" : quote(v.session), v.referrer === null ? "NULL" : quote(v.referrer), quote(v.ua), v.country === null ? "NULL" : quote(v.country), stamp(v.ts)].join(",") + ")").join(",") + ";",
    "INSERT INTO public.formula_usage(session_id,formula_id,created_at) VALUES " + formulas.map(f => "(" + [f.session === null ? "NULL" : quote(f.session), quote(f.formula), stamp(f.ts)].join(",") + ")").join(",") + ";",
    "COMMIT;",
  ].join("\n");
  return { now, users, payments, refunds, pageViews, formulas, invoiceId: "07940000-0000-4000-8000-000000000101", monthEdge, sql };
}

export function expectedActiveUsers(fixture, days) {
  const cutoff = fixture.now - days * DAY;
  return fixture.users.filter((user) => user.active >= cutoff).length;
}

export function expectedPlans(fixture) {
  const counts = new Map();
  for (const user of fixture.users) counts.set(user.plan, (counts.get(user.plan) ?? 0) + 1);
  return [...counts].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const PAID = new Set(["succeeded", "partially_refunded", "refunded"]);
export function expectedFinance(fixture, days) {
  const cutoff = fixture.now - days * DAY;
  const included = fixture.payments.filter((payment) => PAID.has(payment.status) && payment.ts >= cutoff);
  const cents = included.reduce((sum, payment) => sum + payment.cents, 0);
  const buckets = new Map();
  for (const payment of included) {
    const month = new Date(payment.ts).toISOString().slice(0, 7);
    buckets.set(month, (buckets.get(month) ?? 0) + payment.cents);
  }
  return {
    cents,
    revenue: cents / 100,
    arpu: cents / 100 / fixture.users.length,
    refunds: fixture.refunds.filter((refund) => refund.status === "processed" && refund.ts >= cutoff).length,
    months: [...buckets].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => ({ month, revenue: value / 100 })),
  };
}

export function expectedSessions(fixture) {
  const cutoff = fixture.now - 7 * DAY;
  const views = fixture.pageViews.filter((view) => view.ts >= cutoff);
  const sessions = new Map();
  let anonymous = 0;
  for (const view of views) {
    if (!view.session) { anonymous++; continue; }
    const previous = sessions.get(view.session);
    sessions.set(view.session, { count: (previous?.count ?? 0) + 1, first: Math.min(previous?.first ?? view.ts, view.ts), last: Math.max(previous?.last ?? view.ts, view.ts) });
  }
  const totalSessions = sessions.size + anonymous;
  const bounced = [...sessions.values()].filter((session) => session.count === 1).length + anonymous;
  const calcs = fixture.formulas.filter((row) => row.ts >= cutoff);
  const converted = new Set(calcs.map((row) => row.session).filter((id) => id && sessions.has(id))).size;
  const activeIds = new Set(views.filter((view) => view.ts >= fixture.now - 300000 && view.session).map((view) => view.session));
  const activeAnonymous = views.filter((view) => view.ts >= fixture.now - 300000 && !view.session).length;
  const duration = [...sessions.values()].reduce((sum, session) => sum + session.last - session.first, 0);
  const formulaCounts = new Map();
  for (const row of calcs) if (typeof row.formula === "string" && row.formula) formulaCounts.set(row.formula, (formulaCounts.get(row.formula) ?? 0) + 1);
  return {
    totalCalculations: calcs.length,
    activeSessions: activeIds.size + activeAnonymous,
    bounceRate: totalSessions ? Math.round(bounced * 100 / totalSessions) : 0,
    conversionRate: totalSessions ? Math.round(converted * 100 / totalSessions) : 0,
    avgSessionDuration: totalSessions ? Math.round(duration / totalSessions / 1000) : 0,
    formulas: [...formulaCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    plans: expectedPlans(fixture),
  };
}

export function expectedVisitorChart(fixture) {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const first = new Date(fixture.now); first.setHours(0, 0, 0, 0); first.setDate(first.getDate() - 6);
  return Array.from({ length: 7 }, (_, offset) => {
    const from = new Date(first); from.setDate(from.getDate() + offset);
    const until = new Date(from); until.setDate(until.getDate() + 1);
    const sessions = new Set(); let anonymous = 0, pageViews = 0;
    for (const view of fixture.pageViews) {
      if (view.ts < from.getTime() || view.ts >= until.getTime()) continue;
      pageViews++; if (view.session) sessions.add(view.session); else anonymous++;
    }
    const date = [from.getFullYear(), String(from.getMonth() + 1).padStart(2, "0"), String(from.getDate()).padStart(2, "0")].join("-");
    return { day: names[from.getDay()], date, visitors: sessions.size + anonymous, pageViews, views: pageViews };
  });
}

export function expectedFunnel(fixture) {
  const cutoff = fixture.now - 30 * DAY;
  const visits = fixture.pageViews.filter((view) => view.ts >= cutoff && view.ts <= fixture.now);
  const named = visits.filter((view) => view.session);
  const engaged = new Set(named.map((view) => view.session)).size;
  const calculated = new Set(fixture.formulas.filter((row) => row.ts >= cutoff && row.ts <= fixture.now && row.session).map((row) => row.session)).size;
  const frequency = new Map();
  for (const view of named) frequency.set(view.session, (frequency.get(view.session) ?? 0) + 1);
  const returned = [...frequency.values()].filter((count) => count > 1).length;
  const v = visits.length;
  return [
    { stage: "Visit", count: v, percentage: 100 },
    { stage: "Engaged", count: engaged, percentage: v > 0 ? Math.round(engaged / v * 100) : 0 },
    { stage: "Calculated", count: calculated, percentage: v > 0 ? Math.round(calculated / v * 100) : 0 },
    { stage: "Returned", count: returned, percentage: v > 0 ? Math.round(returned / v * 100) : 0 },
  ];
}

export function expectedTraffic(fixture) {
  const cutoff = fixture.now - 30 * DAY;
  const visits = fixture.pageViews.filter((view) => view.ts >= cutoff && view.ts < fixture.now);
  const count = (pick) => { const totals = new Map(); for (const visit of visits) { const key = pick(visit); totals.set(key, (totals.get(key) ?? 0) + 1); } return totals; };
  const leaders = (totals, limit) => [...totals].sort(([a, left], [b, right]) => right - left || (a < b ? -1 : a > b ? 1 : 0)).slice(0, limit);
  const paths = count((visit) => visit.path);
  const countries = count((visit) => visit.country?.trim() || "unknown");
  const sources = count((visit) => { const address = visit.referrer?.trim(); if (!address) return "unknown"; try { return new URL(address).hostname || "unknown"; } catch (error) { if (error instanceof TypeError) return address; throw error; } });
  return {
    topPages: leaders(paths, 10).map(([path, views]) => ({ path, views })),
    geography: leaders(countries, 10).map(([country, views]) => ({ country, views, percentage: Math.round(views / visits.length * 100) })),
    referrals: leaders(sources, 5).map(([source, views]) => ({ source, views })),
    totalViews: visits.length,
  };
}
