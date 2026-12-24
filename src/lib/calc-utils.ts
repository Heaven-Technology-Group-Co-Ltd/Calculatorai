import { CalcVar } from "@/types/formulas";

const DECIMAL_PATTERN = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;
const TIMES_POWER_TEN_PATTERN = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))[xX×*]10\^([+-]?\d+)$/;
const POWER_TEN_PATTERN = /^([+-]?)10\^([+-]?\d+)$/;

export function formatNum(n: number): string {
  if (Number.isNaN(n)) return "—";
  if (!Number.isFinite(n)) return n < 0 ? "-Infinity" : "Infinity";
  const p = Number.parseFloat(n.toPrecision(10));
  if (Number.isInteger(p)) return p.toLocaleString("en-US");
  return p.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  });
}

function resolveCommas(s: string): string {
  // Thousands separators: groups of exactly 3 digits. "1,500" and "1,234,567".
  if (/^-?\d{1,3}(,\d{3})+$/.test(s)) return s.replace(/,/g, "");
  // Single comma as decimal separator (locales that write 1,5): "1,5" → "1.5".
  if (/^-?\d+,\d+$/.test(s)) return s.replace(",", ".");
  // Any other comma use is unsupported: the strict decimal check rejects it
  // instead of silently guessing a value.
  return s;
}

function resolvePowerOfTen(s: string): string {
  const timesTen = TIMES_POWER_TEN_PATTERN.exec(s);
  if (timesTen) return `${timesTen[1]}e${timesTen[2]}`;
  const powerTen = POWER_TEN_PATTERN.exec(s);
  if (powerTen) return `${powerTen[1]}1e${powerTen[2]}`;
  return s;
}

export function normalizeInput(raw: string): string {
  const trimmed = raw.trim().replace(/[−–—]/g, "-");
  return resolvePowerOfTen(resolveCommas(trimmed));
}

export interface ValidationErrorMessages {
  invalidInput: string;
  divByZero: string;
  outOfRange: string;
}

export interface ValidationResult {
  parsed: Record<string, number>;
  rawSaved: Record<string, string>;
  error: string | null;
  invalidFields?: readonly string[];
}

type InputFault = "invalid" | "overflow";

type ParsedNumber = { value: number } | { fault: InputFault };

function parseDecimal(text: string): ParsedNumber {
  if (!DECIMAL_PATTERN.test(text)) return { fault: "invalid" };
  const value = Number(text);
  if (!Number.isFinite(value)) return { fault: "overflow" };
  return { value };
}

function parseFraction(normalized: string, slash: number): ParsedNumber & { zeroDivisor?: true } {
  const numerator = parseDecimal(normalized.slice(0, slash));
  if ("fault" in numerator) return numerator;
  const denominator = parseDecimal(normalized.slice(slash + 1));
  if ("fault" in denominator) return denominator;
  if (denominator.value === 0) return { fault: "invalid", zeroDivisor: true };
  const quotient = numerator.value / denominator.value;
  if (!Number.isFinite(quotient)) return { fault: "overflow" };
  return { value: quotient };
}

function parseInput(raw: string): ParsedNumber & { zeroDivisor?: true } {
  const normalized = normalizeInput(raw);
  const slash = normalized.indexOf("/");
  return slash === -1 ? parseDecimal(normalized) : parseFraction(normalized, slash);
}

function guardValue(entry: string, parsed: Record<string, number>): number {
  const diff = /^(\w+)-(\w+)$/.exec(entry);
  if (diff) return parsed[diff[1]] - parsed[diff[2]];
  const offset = /^(\w+)\+(\d+(?:\.\d+)?)$/.exec(entry);
  if (offset) return parsed[offset[1]] + Number(offset[2]);
  return parsed[entry];
}

function guardFields(entry: string): string[] {
  const diff = /^(\w+)-(\w+)$/.exec(entry);
  if (diff) return [diff[1], diff[2]];
  const offset = /^(\w+)\+/.exec(entry);
  return offset ? [offset[1]] : [entry];
}

export function validateInputs(
  vars: CalcVar[],
  inputs: Record<string, string>,
  errorMessages: ValidationErrorMessages,
  chk?: string[]
): ValidationResult {
  const parsed: Record<string, number> = {};
  const rawSaved: Record<string, string> = {};

  for (const v of vars) {
    const raw = (inputs[v.id] ?? (v.def !== undefined ? String(v.def) : "")).trim();
    rawSaved[v.id] = raw;

    const outcome = parseInput(raw);
    if ("fault" in outcome) {
      const message = outcome.zeroDivisor
        ? errorMessages.divByZero
        : outcome.fault === "overflow" ? errorMessages.outOfRange : errorMessages.invalidInput;
      return { parsed: {}, rawSaved: {}, error: message, invalidFields: [v.id] };
    }
    parsed[v.id] = outcome.value;
  }

  if (chk) {
    for (const entry of chk) {
      if (guardValue(entry, parsed) === 0) {
        return { parsed: {}, rawSaved: {}, error: errorMessages.divByZero, invalidFields: guardFields(entry) };
      }
    }
  }

  return { parsed, rawSaved, error: null };
}

export type ResultFault = "outOfRange" | "undefinedResult";

export function resultFault(res: number | Record<string, number>): ResultFault | null {
  const values = typeof res === "number" ? [res] : Object.values(res);
  if (values.some(Number.isNaN)) return "undefinedResult";
  if (values.some((value) => !Number.isFinite(value))) return "outOfRange";
  return null;
}
