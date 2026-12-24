import { createClient } from "@supabase/supabase-js";

export function ledger(size: number) {
  return Array.from({ length: size }, (_, index) => ({
    id: index + 1,
    amount_cents: 101 + index % 7,
    currency: "usd",
    created_at: index % 2 ? "2026-01-31T23:59:59Z" : "2026-02-01T00:00:00Z",
    status: ["succeeded", "partially_refunded", "refunded"][index % 3],
  }));
}

export class FinanceFixture {
  requests: URL[] = [];
  bytes = 0;
  cap = 1000;
  failAt = 0;
  omitCount = false;
  drift = false;
  repeat = false;
  constructor(public rows: ReturnType<typeof ledger>) {}

  private select(url: URL) {
    const params = url.searchParams;
    const cursor = Number((params.get("id") ?? "").slice(3));
    const offset = Number(params.get("offset"));
    const limit = Math.min(this.cap, Number(params.get("limit")));
    const filtered = this.rows.filter(row => row.id > cursor);
    const page = filtered.slice(offset, offset + limit);
    if (this.repeat && cursor && page.length) page[0] = this.rows[0];
    const count = filtered.length + (this.drift && cursor ? 1 : 0);
    return { page, count, offset };
  }

  private serialize(url: URL, page: ReturnType<typeof ledger>) {
    if (!url.pathname.endsWith("/payments")) return JSON.stringify(page);
    const includeId = url.searchParams.get("select")?.startsWith("id,");
    return JSON.stringify(page.map(({ id, amount_cents, currency, created_at }) =>
      ({ id: includeId ? id : undefined, amount_cents, currency, created_at })));
  }

  private reply(url: URL, init?: RequestInit) {
    this.requests.push(url);
    if (this.requests.length === this.failAt) return Response.json({ message: "private" }, { status: 400 });
    const head = init?.method === "HEAD";
    const { page, count, offset } = this.select(url);
    if (!head && offset > count) return Response.json({ code: "PGRST103" }, { status: 416 });
    const body = head ? null : this.serialize(url, page);
    if (body) this.bytes += body.length;
    return new Response(body, { headers: this.headers(count, init) });
  }

  private headers(count: number, init?: RequestInit) {
    const exact = new Headers(init?.headers).get("prefer")?.includes("count=exact");
    if (exact && !this.omitCount) return { "Content-Range": "*/" + count };
    return undefined;
  }

  client() {
    return createClient("https://example.invalid", "fixture-only", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: async (input, init) => this.reply(new URL(String(input)), init) },
    });
  }
}
