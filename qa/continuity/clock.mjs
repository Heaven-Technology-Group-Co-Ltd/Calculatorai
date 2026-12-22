import { pair } from "../../src/p32/probe.ts";
import { schedule, tick, compare } from "./timing.mjs";

export class BenchClock {
  constructor(state, env) {
    this.db = state.storage;
    this.readers = env.READERS;
  }

  async start(name) {
    const proposed = schedule(name, Date.now());
    if (!proposed.count) return new Response(null, { status: 410 });
    await this.db.transaction(async db => {
      if (await db.get("run")) return;
      await db.put("run", proposed);
      await db.setAlarm(proposed.start);
    });
    return this.page("");
  }

  async page(cursor) {
    const rows = await this.db.list({ prefix: "slot/", startAfter: cursor, limit: 100 });
    return Response.json({ run: await this.db.get("run"), next: await this.db.getAlarm(),
      slots: Object.fromEntries(rows) }, { headers: { "cache-control": "no-store" } });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "POST") return this.start(url.pathname.slice(1));
    if (request.method === "DELETE") {
      await this.db.put("stopped", true);
      await this.db.deleteAlarm();
      return new Response(null, { status: 204 });
    }
    return this.page(url.searchParams.get("after") || "");
  }

  async alarm() {
    const run = await this.db.get("run");
    if (!run || await this.db.get("stopped")) return;
    const utc = Date.now();
    const slot = tick(run, utc);
    if (slot.next) await this.db.setAlarm(slot.next);
    if (!slot.record) return;
    const key = "slot/" + String(slot.index).padStart(5, "0");
    if (await this.db.get(key)) return;
    try {
      const sample = run.name === "p32" ? await pair() : await compare(this.readers, slot.index);
      await this.db.put(key, { due: slot.due, utc, ...sample });
    } catch (failure) {
      await this.db.put(key, { due: slot.due, utc, failed: true, reason: failure.name });
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!env.CONTROL || request.headers.get("authorization") !== "Bearer " + env.CONTROL)
      return new Response(null, { status: 404 });
    if (!["/p32", "/p42"].includes(url.pathname)) return new Response(null, { status: 404 });
    if (!["GET", "POST", "DELETE"].includes(request.method)) return new Response(null, { status: 405 });
    const id = env.CLOCK.idFromName("20261221" + url.pathname);
    return env.CLOCK.get(id, { locationHint: "apac-se" }).fetch(request);
  },
};
