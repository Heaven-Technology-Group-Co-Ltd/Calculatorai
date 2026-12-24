import { describe, expect, it } from "vitest";
import { cohortBucket, recommend, selectReader } from "../canary";

const now = 3_000_000;
const safe = { singleWriter: true, parity: true, falseGreen: false, accessViolation: false, duplicateCharge: false };
const healthy = { requests: 500, failures: 0 };
const previous = { candidate: healthy, control: healthy, p95: 320, end: now - 300_000 };
const current = { ...previous, end: now };
const ready = { stage: 1, started: now - 1_800_000, candidateRequests: 1000,
  prerequisitesMet: true, windows: [previous, current] };
const rollback = { action: "rollback", next: 0 };
const decide = (change: Record<string, unknown>) => recommend(safe, { ...ready, ...change }, now);

describe("offline status canary", () => {
  it("keeps a trusted opaque cohort stable and sends unknown identities to origin", async () => {
    const bucket = await cohortBucket("test-session");
    expect(bucket).toBe(await cohortBucket("test-session"));
    expect(selectReader(100, bucket)).toBe("cached");
    expect(selectReader(100, await cohortBucket(""))).toBe("origin");
  });

  it.each([0, 1, 5, 25, 100] as const)("allocates exactly %i of 100 stable buckets", stage => {
    const cohorts = Array.from({ length: 100 }, (_, bucket) => selectReader(stage, bucket));
    expect(cohorts.filter(reader => reader === "cached")).toHaveLength(stage);
    expect(cohorts.slice(0, stage).every(reader => reader === "cached")).toBe(true);
    expect(selectReader(stage, NaN)).toBe("origin");
  });

  it.each([[0, 1], [1, 5], [5, 25], [25, 100]])("only recommends a review at %i", (stage, next) => {
    expect(decide({ stage })).toEqual({ action: "review", next });
  });

  it.each([
    { stage: 100 }, { stage: 3 }, { started: ready.started + 1 }, { candidateRequests: 999 },
    { prerequisitesMet: false }, { windows: [] }, { windows: [current, previous] },
    { windows: [previous, { ...current, candidate: { requests: 99, failures: 0 } }] },
    { windows: [previous, { ...current, control: { requests: 100, failures: 101 } }] },
    { windows: [previous, { ...current, p95: NaN }] },
    { windows: [previous, { ...current, p95: 500 }] },
    { windows: [previous, { ...current, p95: 700 }] },
  ])("holds for insufficient or inconclusive evidence %#", change => {
    expect(decide(change)).toEqual({ action: "hold" });
  });

  it.each(Object.keys(safe) as (keyof typeof safe)[])("stops immediately for %s", signal => {
    expect(recommend({ ...safe, [signal]: !safe[signal] }, null, now)).toEqual(rollback);
  });

  it("fails closed without safety evidence", () => {
    expect(recommend({}, ready, now)).toEqual(rollback);
  });

  it("requires consecutive closed breaches and respects the 0.2 percentage point boundary", () => {
    const windows = ready.windows.map(w => ({ ...w, candidate: { ...healthy, failures: 1 } }));
    expect(decide({ windows }).action).toBe("review");
    expect(decide({ windows: windows.map(w => ({ ...w, candidate: { ...healthy, failures: 2 } })) })).toEqual(rollback);
    expect(decide({ windows: windows.map(w => ({ ...w, p95: 501 })) })).toEqual(rollback);
    expect(recommend(safe, { ...ready, windows }, now + 300_000).action).toBe("hold");
  });
});
