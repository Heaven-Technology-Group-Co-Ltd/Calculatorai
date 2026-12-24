/**
 * History payload contract — encodes a calculation entry as a single JSON
 * string for the calculation_history.expression column (legacy rows store
 * plain expressions; decode returns null for those).
 */

import { FIELD_LIMITS } from "@/lib/validation/vocabulary";

export const MAX_HISTORY_RESULTS = 16;
export const HISTORY_RESULT_LIMITS = { key: 64, label: 256, value: FIELD_LIMITS.historyResult, unit: 256 } as const;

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

function withinLimit(text: unknown, max: number): text is string {
  return typeof text === "string" && text.length > 0 && text.length <= max;
}

function isResultEntry(value: unknown): value is HistoryResultEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return withinLimit(entry.key, HISTORY_RESULT_LIMITS.key)
    && withinLimit(entry.label, HISTORY_RESULT_LIMITS.label)
    && withinLimit(entry.value, HISTORY_RESULT_LIMITS.value)
    && typeof entry.unit === "string" && entry.unit.length <= HISTORY_RESULT_LIMITS.unit;
}

function validResultEntries(value: unknown): value is HistoryResultEntry[] {
  return Array.isArray(value) && value.length > 0 && value.length <= MAX_HISTORY_RESULTS && value.every(isResultEntry);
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
    if (validResultEntries(obj.results)) {
      payload.results = obj.results;
    }
    return payload;
  } catch {
    return null;
  }
}
