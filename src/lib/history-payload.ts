/**
 * History payload contract — encodes a calculation entry as a single JSON
 * string for the calculation_history.expression column (legacy rows store
 * plain expressions; decode returns null for those).
 */

export interface HistoryPayload {
  calcId: string;
  calcTitle: string;
  inputs: Record<string, string>;
  result: string;
  unit: string;
  results?: HistoryResultEntry[];
}

export interface HistoryResultEntry {
  key: string;
  label: string;
  value: string;
  unit: string;
}

function isResultEntry(value: unknown): value is HistoryResultEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.key === "string" && typeof entry.label === "string"
    && typeof entry.value === "string" && typeof entry.unit === "string";
}

export function encodeHistoryPayload(p: HistoryPayload): string {
  return JSON.stringify(p);
}

export function decodeHistoryExpression(raw: unknown): HistoryPayload | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    if (
      typeof obj.calcId !== "string" ||
      typeof obj.calcTitle !== "string" ||
      typeof obj.result !== "string" ||
      typeof obj.unit !== "string" ||
      typeof obj.inputs !== "object" ||
      obj.inputs === null
    ) {
      return null;
    }
    const inputs = obj.inputs as Record<string, unknown>;
    for (const value of Object.values(inputs)) {
      if (typeof value !== "string") return null;
    }
    const payload: HistoryPayload = {
      calcId: obj.calcId,
      calcTitle: obj.calcTitle,
      inputs: inputs as Record<string, string>,
      result: obj.result,
      unit: obj.unit,
    };
    if (Array.isArray(obj.results) && obj.results.length > 0 && obj.results.every(isResultEntry)) {
      payload.results = obj.results;
    }
    return payload;
  } catch {
    return null;
  }
}
