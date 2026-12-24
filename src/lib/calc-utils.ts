import { CalcVar } from "@/types/formulas";

const DECIMAL_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const TIMES_POWER_TEN_PATTERN = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))[xX×*]10\^([+-]?\d+)$/;
const POWER_TEN_PATTERN = /^([+-]?)10\^([+-]?\d+)$/;

const TINY_THRESHOLD = 1e-6;

export function formatNum(n: number): string {
  if (Number.isNaN(n)) return "—";
  if (!Number.isFinite(n)) return n < 0 ? "-Infinity" : "Infinity";
  if (n === 0) return "0";
  const p = Number.parseFloat(n.toPrecision(10));
  if (p === 0) return "0";
  if (Math.abs(p) < TINY_THRESHOLD) return p.toExponential();
  if (Number.isInteger(p)) return p.toLocaleString("en-US");
  return p.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  });
}

function resolveCommas(s: string): string {
  // Thousands separators: groups of exactly 3 digits. "1,500" and "1,234,567".
  if (/^[+-]?\d{1,3}(,\d{3})+$/.test(s)) return s.replace(/,/g, "");
  // Single comma as decimal separator (locales that write 1,5): "1,5" → "1.5".
  if (/^[+-]?\d+,\d+$/.test(s)) return s.replace(",", ".");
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

type InputFault = "invalid" | "overflow" | "underflow";

type ParsedNumber = { value: number } | { fault: InputFault };

function hasNonZeroMantissa(text: string): boolean {
  return /[1-9]/.test(text.split(/[eE]/)[0]);
}

function parseDecimal(text: string): ParsedNumber {
  if (!DECIMAL_PATTERN.test(text)) return { fault: "invalid" };
  const value = Number(text);
  if (!Number.isFinite(value)) return { fault: "overflow" };
  if (value === 0 && hasNonZeroMantissa(text)) return { fault: "underflow" };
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
  const normalized = normalizeInput(raw).replace(/\s*\/\s*/g, "/");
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

type GuardError = "invalidInput" | "divByZero";

interface GuardViolation {
  error: GuardError;
  fields: string[];
}

type CompareOp = ">=" | "<=" | ">" | "<";

interface Comparison {
  lhs: string;
  op: CompareOp;
  rhs: string;
}

interface LinearValue {
  value: number;
  vars: string[];
}

function parseComparison(entry: string): Comparison | null {
  for (let index = 0; index < entry.length; index += 1) {
    const char = entry[index];
    if (char !== ">" && char !== "<") continue;
    const op = (entry[index + 1] === "=" ? `${char}=` : char) as CompareOp;
    const rhsStart = index + op.length;
    return { lhs: entry.slice(0, index).trim(), op, rhs: entry.slice(rhsStart).trim() };
  }
  return null;
}

function linearTerm(rawTerm: string, parsed: Record<string, number>): LinearValue | null {
  const negative = rawTerm.startsWith("-");
  const term = negative ? rawTerm.slice(1) : rawTerm;
  const sign = negative ? -1 : 1;
  const scaled = /^(?:(\d+(?:\.\d+)?)\*)?([A-Za-z_]\w*)$/.exec(term);
  if (scaled) {
    const factor = scaled[1] ? Number(scaled[1]) : 1;
    return { value: sign * factor * parsed[scaled[2]], vars: [scaled[2]] };
  }
  if (/^\d+(?:\.\d+)?$/.test(term)) return { value: sign * Number(term), vars: [] };
  return null;
}

function evaluateLinear(expr: string, parsed: Record<string, number>): LinearValue | null {
  let value = 0;
  const vars: string[] = [];
  const compact = expr.replace(/\s/g, "");
  if (!compact) return null;
  for (const rawTerm of compact.replace(/-/g, "+-").split("+")) {
    if (!rawTerm) continue;
    const term = linearTerm(rawTerm, parsed);
    if (!term) return null;
    value += term.value;
    vars.push(...term.vars);
  }
  return { value, vars };
}

function satisfies(lhs: number, op: CompareOp, rhs: number): boolean {
  if (op === ">=") return lhs >= rhs;
  if (op === "<=") return lhs <= rhs;
  if (op === ">") return lhs > rhs;
  return lhs < rhs;
}

function comparisonFields(comparison: Comparison, parsed: Record<string, number>): string[] {
  const lhs = evaluateLinear(comparison.lhs, parsed);
  const rhs = evaluateLinear(comparison.rhs, parsed);
  const vars = [...(lhs?.vars ?? []), ...(rhs?.vars ?? [])];
  if (vars.length > 0) return [...new Set(vars)];
  const rawTokens = `${comparison.lhs}+${comparison.rhs}`.split(/\s*[+\-*]\s*/);
  const identifiable = rawTokens.filter((token) => /^[A-Za-z_]\w*$/.test(token) && token in parsed);
  if (identifiable.length > 0) return [...new Set(identifiable)];
  const entries = Object.keys(parsed);
  return entries.length === 1 ? entries : [];
}

function comparisonViolation(comparison: Comparison, parsed: Record<string, number>): GuardViolation | null {
  const lhs = evaluateLinear(comparison.lhs, parsed);
  const rhs = evaluateLinear(comparison.rhs, parsed);
  if (!lhs || !rhs) return { error: "invalidInput", fields: comparisonFields(comparison, parsed) };
  if (satisfies(lhs.value, comparison.op, rhs.value)) return null;
  const error: GuardError = lhs.value === 0 && rhs.value === 0 ? "divByZero" : "invalidInput";
  return { error, fields: [...new Set([...lhs.vars, ...rhs.vars])] };
}

function guardViolation(entry: string, parsed: Record<string, number>): GuardViolation | null {
  const comparison = parseComparison(entry);
  if (comparison) return comparisonViolation(comparison, parsed);
  if (/[<>]/.test(entry)) return { error: "invalidInput", fields: guardFields(entry) };
  if (guardValue(entry, parsed) !== 0) return null;
  return { error: "divByZero", fields: guardFields(entry) };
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
        : outcome.fault === "invalid" ? errorMessages.invalidInput : errorMessages.outOfRange;
      return { parsed: {}, rawSaved: {}, error: message, invalidFields: [v.id] };
    }
    parsed[v.id] = outcome.value;
  }

  if (chk) {
    for (const entry of chk) {
      const violation = guardViolation(entry, parsed);
      if (violation) {
        const message = violation.error === "divByZero" ? errorMessages.divByZero : errorMessages.invalidInput;
        return { parsed: {}, rawSaved: {}, error: message, invalidFields: violation.fields };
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
