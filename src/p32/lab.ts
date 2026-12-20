import { snapshot, type Snapshot } from "../lib/status/snapshot-contract";
import { qa, station, regions, schedule, stations, type Bindings, type Run } from "./regions";
import { pair } from "./probe";

interface StorageApi {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  list(options: { prefix: string; limit: number; startAfter: string }): Promise<Map<string, unknown>>;
  setAlarm(time: number): Promise<void>;
  getAlarm(): Promise<number | null>;
  deleteAlarm(): Promise<void>;
}

async function distribute(env: Bindings) {
  const started = Date.now();
  const response = await fetch(qa + "/rest/v1/rpc/status_p2_read", {
    method: "POST", headers: { apikey: env.QA_PUBLISHABLE_KEY.trim(), "Content-Type": "application/json" },
    body: "{}", redirect: "manual", signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("QA snapshot read failed");
  const report = snapshot.parse(await response.json());
  const rpc = Date.now() - started;
  const age = Date.now() - Date.parse(report.observedAt);
  if (age < -5000 || age > 120000) throw new Error("Outside QA freshness window");
  const copies = await Promise.allSettled(regions.map(async region => {
    const ack = await station(env, region, true).fetch("https://private/copy", {
      method: "POST", body: JSON.stringify(report),
    });
    if (!ack.ok) throw new Error("Copy failed");
  }));
  const failed = copies.filter(copy => copy.status === "rejected").length;
  return { started, observedAt: report.observedAt, rpc, failed, elapsed: Date.now() - started };
}

export class ColdLab {
  private db: StorageApi;
  constructor(ctx: { storage: StorageApi }, private env: Bindings) {
    this.db = ctx.storage;
  }

  private async copy(request: Request) {
    const incoming = snapshot.parse(await request.json());
    const current = await this.db.get<Snapshot>("report");
    if (!current || Date.parse(incoming.observedAt) > Date.parse(current.observedAt)) {
      await this.db.put("report", incoming);
    }
    return new Response(null, { status: 204 });
  }

  private async arm(request: Request) {
    const run = await request.json() as Run;
    if (!stations.includes(run.name) || !Number.isSafeInteger(run.start)) return new Response(null, { status: 400 });
    const current = await this.db.get<Run>("run");
    if (current && current.start !== run.start) return new Response(null, { status: 409 });
    const next = schedule(run, Date.now()).next;
    if (!next) return new Response(null, { status: 410 });
    await this.db.put("run", run);
    await this.db.setAlarm(next);
    return Response.json({ run, next });
  }

  private async rows(url: URL) {
    const cursor = url.searchParams.get("after") ?? "";
    const page = await this.db.list({ prefix: "slot/", startAfter: cursor || "slot/", limit: 400 });
    return Response.json({ next: await this.db.getAlarm(), slots: Object.fromEntries(page) });
  }

  async fetch(request: Request) {
    const url = new URL(request.url);
    switch (url.pathname) {
      case "/copy": return this.copy(request);
      case "/read": return Response.json(await this.db.get("report") ?? null);
      case "/arm": return this.arm(request);
      case "/rows": return this.rows(url);
      case "/stop": await this.db.deleteAlarm(); return Response.json({ stopped: true });
      default: return new Response(null, { status: 404 });
    }
  }

  async alarm() {
    const run = await this.db.get<Run>("run");
    if (!run) return;
    const slot = schedule(run, Date.now());
    if (slot.next) await this.db.setAlarm(slot.next);
    if (!slot.execute) return;
    const key = "slot/" + String(slot.index).padStart(5, "0");
    if (await this.db.get(key)) return;
    try {
      const reading = run.name === "publisher" ? await distribute(this.env) : await pair();
      await this.db.put(key, { due: slot.due, ...reading });
    } catch (failure) {
      await this.db.put(key, { due: slot.due, failed: true, reason: String(failure instanceof Error && failure.name) });
    }
  }
}
