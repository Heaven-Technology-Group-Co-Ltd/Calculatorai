import { z } from "zod";

const stages = [0, 1, 5, 25, 100] as const;
type Stage = typeof stages[number];
const windowMs = 300_000;
const count = z.number().int().nonnegative();
const arm = z.object({ requests: count.positive(), failures: count })
  .refine(arm => arm.failures <= arm.requests);
const period = z.object({
  end: count,
  candidate: arm,
  control: arm,
  p95: z.number().nonnegative(),
});
type Period = z.infer<typeof period>;
const evidence = z.object({
  stage: z.literal(stages),
  started: count,
  candidateRequests: count,
  prerequisitesMet: z.boolean(),
  windows: z.tuple([period, period]),
});
const safety = z.object({
  singleWriter: z.boolean(),
  parity: z.boolean(),
  falseGreen: z.boolean(),
  accessViolation: z.boolean(),
  duplicateCharge: z.boolean(),
});

export async function cohortBucket(opaqueId: string) {
  if (!opaqueId.trim()) return -1;
  const bytes = new TextEncoder().encode("status-p3/" + opaqueId);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return new DataView(digest).getUint32(0) % 100;
}

export function selectReader(stage: Stage, bucket: number) {
  if (!Number.isInteger(bucket) || bucket < 0 || bucket >= 100) return "origin";
  return stages.includes(stage) && bucket < stage ? "cached" : "origin";
}

function breach({ candidate, control, p95 }: Period) {
  const a = BigInt(candidate.requests);
  const b = BigInt(control.requests);
  const excess = BigInt(candidate.failures) * b - BigInt(control.failures) * a;
  return p95 > 500 || excess * BigInt(500) > a * b;
}

function usable([first, last]: [Period, Period], now: number, started: number) {
  const closed = Math.floor(now / windowMs) * windowMs;
  if (last.end !== closed || first.end !== closed - windowMs) return false;
  if (first.end - windowMs < started) return false;
  return [first, last].every(w => Math.min(w.candidate.requests, w.control.requests) >= 100);
}

function unsafe(flags: z.infer<typeof safety>) {
  return !flags.singleWriter || !flags.parity || flags.falseGreen || flags.accessViolation || flags.duplicateCharge;
}

function review(record: z.infer<typeof evidence>) {
  const { stage, started, candidateRequests, prerequisitesMet, windows } = record;
  if (!prerequisitesMet || stage === 100) return { action: "hold" } as const;
  if (candidateRequests < windows[0].candidate.requests + windows[1].candidate.requests) {
    return { action: "hold" } as const;
  }
  if (windows[1].end - started < 1_800_000 || candidateRequests < 1000) return { action: "hold" } as const;
  if (windows.some(w => w.p95 >= 500)) return { action: "hold" } as const;
  return { action: "review", next: stages[stages.indexOf(stage) + 1] } as const;
}

export function recommend(signals: unknown, metrics: unknown, now = Date.now()) {
  const flags = safety.safeParse(signals);
  if (!flags.success || unsafe(flags.data)) return { action: "rollback", next: 0 } as const;
  const parsed = evidence.safeParse(metrics);
  if (!parsed.success) return { action: "hold" } as const;
  const { windows, started } = parsed.data;
  if (!usable(windows, now, started)) return { action: "hold" } as const;
  if (windows.every(breach)) return { action: "rollback", next: 0 } as const;
  if (windows.some(breach)) return { action: "hold" } as const;
  return review(parsed.data);
}
