type Stage = "snapshot_read" | "guard" | "client" | "maintenance" | "prune" | "probes" | "db" |
  "stripe" | "email" | "runtime" | "insert" | "stats_read" | "stats_compute" | "json";
type Marker = "first_request" | "snapshot_hit" | "snapshot_miss" | "maintenance_hit" |
  "stripe_hit" | "email_hit" | "stats_hit" | "stats_error" | "insert_error" | "prune_error" |
  "maintenance_error";

let firstRequest = true;

export class StatusTiming {
  private readonly enabled = process.env.STATUS_TIMING === "1";
  private readonly started = this.now();
  private readonly metrics: string[] = [];

  constructor() {
    if (firstRequest) this.mark("first_request");
    firstRequest = false;
  }

  private now() {
    return this.enabled ? performance.now() : 0;
  }

  mark(marker: Marker) {
    if (this.enabled) this.metrics.push(marker);
  }

  start(stage: Stage) {
    const start = this.now();
    return () => this.duration(stage, start);
  }

  private duration(stage: Stage | "handler", start: number) {
    if (this.enabled) this.metrics.push(`${stage};dur=${(this.now() - start).toFixed(2)}`);
  }

  async measure<T>(stage: Stage, run: () => PromiseLike<T>): Promise<T> {
    const stop = this.start(stage);
    try {
      return await run();
    } finally {
      stop();
    }
  }

  finish(response: Response) {
    if (this.enabled) {
      this.duration("handler", this.started);
      response.headers.append("Server-Timing", this.metrics.join(", "));
    }
    return response;
  }
}
