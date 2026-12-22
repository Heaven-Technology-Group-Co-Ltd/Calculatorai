import { createClient } from "@supabase/supabase-js";

export function view(index: number, path = "/tools", country: string | null = "TH", referrer: string | null = null) {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    path, country, referrer,
  };
}

type Visit = ReturnType<typeof view>;

export class TrafficFixture {
  counts: (number | null)[] = [];
  requests: URL[] = [];
  cursors: (string | null)[] = [];
  headCalls = 0;
  failPage = 0;
  failCount = 0;
  pageLimit = 1000;
  stall = false;
  ignoreAbort = false;
  aborted = false;

  constructor(public visits: Visit[]) {}

  client() {
    return createClient("https://example.invalid", "fixture-only", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        this.requests.push(url);
        if (this.stall) {
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener("abort", () => {
              this.aborted = true;
              if (this.ignoreAbort) return;
              reject(new DOMException("cancelled", "AbortError"));
            }, { once: true });
          });
        }
        if (init?.method === "HEAD") return this.count(new Headers(init.headers));
        return this.page(url.searchParams);
      } },
    });
  }

  private count(headers: Headers) {
    const total = this.counts.length ? this.counts.shift() : this.visits.length;
    if (++this.headCalls === this.failCount) return new Response(null, { status: 400 });
    if (!headers.get("prefer")?.includes("count=exact") || total == null) return new Response(null);
    return new Response(null, { headers: { "Content-Range": `*/${total}` } });
  }

  private page(query: URLSearchParams) {
    const cursor = query.get("id");
    this.cursors.push(cursor);
    if (this.cursors.length === this.failPage) return Response.json({ message: "private-row" }, { status: 400 });
    const offset = cursor ? this.visits.findIndex(row => "gt." + row.id === cursor) + 1 : 0;
    const size = Math.min(this.pageLimit, Number(query.get("limit")));
    return Response.json(this.visits.slice(offset, offset + size));
  }
}
