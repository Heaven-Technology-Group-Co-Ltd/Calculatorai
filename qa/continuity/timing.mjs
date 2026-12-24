const first = Date.parse("2026-12-20T16:04:30Z");

export function schedule(name, now) {
  if (name === "p42") return { name, start: now + 3000, step: 60000, count: 1440 };
  if (name !== "p32") throw new Error("Unknown run");
  const offset = Math.max(0, Math.ceil((now + 3000 - first) / 300000));
  return { name, start: first + offset * 300000, step: 300000, count: Math.max(0, 2016 - offset) };
}

export function tick(run, now) {
  const index = Math.floor((now - run.start) / run.step);
  const due = run.start + index * run.step;
  const next = index < run.count ? Math.max(run.start, due + run.step) : null;
  return { index, due, next, record: index >= 0 && index < run.count && now - due < 14000 };
}

function ordered(key, field) {
  if (!field || typeof field !== "object" || Array.isArray(field)) return field;
  return Object.fromEntries(Object.entries(field).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

async function sample(readers, arm) {
  const start = Date.now();
  const response = await readers.fetch("https://private/" + arm, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("Reader failed");
  const report = await response.json();
  const ms = Date.now() - start;
  if (!report.success || report.data.status !== "operational") throw new Error("Invalid report");
  return { ms, canonical: JSON.stringify(report, ordered) };
}

export async function compare(readers, index) {
  const order = index % 2 ? ["ts", "rust"] : ["rust", "ts"];
  const readings = {};
  for (const arm of order) readings[arm] = await sample(readers, arm);
  return { first: order[0], rustMs: readings.rust.ms, tsMs: readings.ts.ms,
    equal: readings.rust.canonical === readings.ts.canonical };
}
