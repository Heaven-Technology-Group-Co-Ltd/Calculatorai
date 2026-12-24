// types/formulas.ts
// Formula Library — core type definitions for the generic FormulaCard system

import type { Lang, Translation } from "@/types/locale";

export type { Lang, Translation };

export interface CalcVar {
  id: string;
  label: Translation;
  u?: string;
  placeholder?: Translation;
  def?: number;
}

export type MathSubject =
  | "geometry"
  | "algebra"
  | "statistics"
  | "calculus"
  | "logic"
  | "physics"
  | "numbers"
  | "financial"
  | "business"
  | "investment"
  | "economics"
  | "accounting"
  | "structure"
  | "mechanics"
  | "hydraulics"
  | "geotechnical"
  | "materials";

export type FormulaFn = (
  v: Record<string, number>,
) => number | Record<string, number>;

export interface FormulaResultEntry {
  key: string;
  label: string;
  value: string;
  unit: string;
}

export interface FormulaDef {
  id: string;
  level: "elementary" | "middleSchool" | "highSchool" | "university";
  cat: Translation;
  subject: string;
  icon: string;
  title: Translation;
  fStr: string;
  /** Scope/precision note shown with the formula, e.g. number of cash-flow periods. */
  scope?: Translation;
  /** Prominent safety notice for educational-only calculators (e.g. dosage). */
  disclaimer?: Translation;
  vars: CalcVar[];
  unit: string;
  fn: FormulaFn;
  /** Division-by-zero guards (`x`, `a-b`, `a+N`) and domain comparisons (`x>=0`, `r>-100`, `p-vc>0`, `totalGP<=4*totalCredits`). */
  chk?: string[];
  multiResult?: string[];
  resultLabels?: Record<string, Translation>;
}

/** Grouped formulas by category for section rendering */
export interface FormulaGroup {
  category: string;
  label: Translation;
  formulas: FormulaDef[];
}

/** Result payload emitted by FormulaCard */
export interface FormulaResult {
  calcId: string;
  calcTitle: string;
  inputs: Record<string, string>;
  result: string;
  unit: string;
  /** All results for multi-result formulas; absent for single-result entries and legacy rows. */
  results?: FormulaResultEntry[];
}
