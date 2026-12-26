"use client";

import React, { useState, useCallback, useId, useMemo } from "react";
import {
  ChevronDown,
  Calculator,
  RotateCw,
  Square,
  Variable,
  BarChart3,
  FunctionSquare,
  Atom,
  Hash,
  DollarSign,
  Briefcase,
  TrendingUp,
  LineChart,
  BookOpen,
  Building2,
  Settings,
  Droplets,
  Layers,
  Box,
  type LucideIcon,
} from "lucide-react";
import type { FormulaDef, FormulaResult, FormulaResultEntry } from "@/types/formulas";
import type { Lang } from "@/types/locale";
import { formatNum, resultFault, validateInputs } from "@/lib/calc-utils";
import { uiTranslations } from "@/lib/translations";
import { departments } from "@/lib/math-data";
import { levelMeta } from "@/lib/formulas/registry";
import styles from "./FormulaCard.module.css";
import { motion, AnimatePresence } from "framer-motion";

/* ─── Subject → Icon Mapping ─── */
const subjectIcon: Record<string, LucideIcon> = {
  geometry: Square,
  algebra: Variable,
  statistics: BarChart3,
  calculus: FunctionSquare,
  physics: Atom,
  numbers: Hash,
  financial: DollarSign,
  business: Briefcase,
  investment: TrendingUp,
  economics: LineChart,
  accounting: BookOpen,
  structure: Building2,
  mechanics: Settings,
  hydraulics: Droplets,
  geotechnical: Layers,
  materials: Box,
};

/* ─── Department → Flat Background Color Mapping ─── */
const DEPT_BG: Record<string, string> = {
  business: "rgba(249, 115, 22, 0.08)",
  "civil-engineering": "var(--error-bg)",
};

function getIconBg(subject?: string): string {
  if (!subject) return "rgba(255, 255, 255, 0.04)";

  // Find department by matching subject to its subjects array
  const dept = departments.find((d) =>
    d.subjects.includes(subject as FormulaDef["subject"]),
  );
  if (dept) return DEPT_BG[dept.id] ?? "rgba(255, 255, 255, 0.04)";

  return "rgba(255, 255, 255, 0.04)";
}

/* ─── Subject → Department label lookup ─── */
interface DeptLabel {
  id: string;
  label: Record<string, string>;
}

function getDepartmentForSubject(subject?: string): DeptLabel | undefined {
  if (!subject) return undefined;
  const dept = departments.find((d) =>
    d.subjects.includes(subject as FormulaDef["subject"]),
  );
  if (!dept) return undefined;
  return {
    id: dept.id,
    label: dept.label as unknown as Record<string, string>,
  };
}

type CalcOutcome =
  | { kind: "error"; message: string }
  | { kind: "single"; value: number }
  | { kind: "multi"; values: Record<string, number> };

function computeOutcome(formula: FormulaDef, lang: Lang, parsed: Record<string, number>): CalcOutcome {
  const res = formula.fn(parsed);
  const fault = resultFault(res);
  if (fault === "undefinedResult") return { kind: "error", message: uiTranslations.undefinedResult[lang] };
  if (fault === "outOfRange") return { kind: "error", message: uiTranslations.outOfRange[lang] };
  if (typeof res === "object" && res !== null) return { kind: "multi", values: res };
  return { kind: "single", value: res };
}

function resultEntries(formula: FormulaDef, lang: Lang, values: Record<string, number>): FormulaResultEntry[] {
  return Object.entries(values).map(([key, value]) => ({
    key,
    label: formula.resultLabels?.[key]?.[lang] ?? key,
    value: formatNum(value),
    unit: formula.unit,
  }));
}

/* ─── Component ─── */
interface FormulaCardProps {
  formula: FormulaDef;
  lang: Lang;
  showFormula?: boolean;
  onResult?: (result: FormulaResult) => void;
  initialInputs?: Record<string, string> | null;
  onDraftChange?: (id: string, inputs: Record<string, string>, edited: boolean) => void;
  headerId?: string;
}

function FormulaCardInner({
  formula,
  lang,
  showFormula = true,
  onResult,
  initialInputs,
  onDraftChange,
  headerId,
}: FormulaCardProps) {
  const [expanded, setExpanded] = useState(() => initialInputs != null);
  const [inputs, setInputs] = useState<Record<string, string>>(() => {
    if (initialInputs) return initialInputs;
    const init: Record<string, string> = {};
    formula.vars.forEach((v) => {
      if (v.def !== undefined) init[v.id] = String(v.def);
    });
    return init;
  });
  const [result, setResult] = useState<string | null>(null);
  const [multiResult, setMultiResult] = useState<Record<string, number> | null>(
    null,
  );
  const [error, setError] = useState<{ message: string; fields: readonly string[] } | null>(null);
  const formId = useId();
  const errorId = `${formId}-error`;
  const errorFields = error?.fields
    .map(id => formula.vars.find(v => v.id === id)?.label[lang])
    .filter(Boolean)
    .join(", ");

  const IconComponent = subjectIcon[formula.subject] ?? Calculator;
  const iconBg = getIconBg(formula.subject);
  const deptInfo = getDepartmentForSubject(formula.subject);

  /* ── Formula preview text ── */
  const formulaPreview = useMemo(() => {
    if (formula.fStr) return formula.fStr;
    const desc = formula.title[lang];
    return desc.length > 40 ? desc.substring(0, 40) + "…" : desc;
  }, [formula.fStr, formula.title, lang]);

  const handleToggle = useCallback(() => {
    setExpanded((prev) => !prev);
  }, []);

  const showError = useCallback((message: string, fields: readonly string[]) => {
    setError({ message, fields });
    setResult(null);
    setMultiResult(null);
  }, []);

  const handleCalculate = useCallback(() => {
    const validation = validateInputs(
      formula.vars,
      inputs,
      {
        invalidInput: uiTranslations.invalidInput[lang],
        divByZero: uiTranslations.divByZero[lang],
        outOfRange: uiTranslations.outOfRange[lang],
      },
      formula.chk,
    );

    if (validation.error) {
      showError(validation.error, validation.invalidFields ?? []);
      return;
    }

    try {
      const outcome = computeOutcome(formula, lang, validation.parsed);
      if (outcome.kind === "error") {
        showError(outcome.message, []);
        return;
      }
      const first = outcome.kind === "single" ? outcome.value : Object.values(outcome.values)[0];
      const formatted = formatNum(first);
      setError(null);
      setResult(outcome.kind === "single" ? formatted : null);
      setMultiResult(outcome.kind === "multi" ? outcome.values : null);
      const results = outcome.kind === "multi" ? resultEntries(formula, lang, outcome.values) : undefined;
      onResult?.({
        calcId: formula.id,
        calcTitle: formula.title[lang],
        inputs: validation.rawSaved,
        result: formatted,
        unit: formula.unit,
        ...(results ? { results } : {}),
      });
    } catch {
      showError(uiTranslations.calcError[lang], []);
    }
  }, [formula, inputs, lang, onResult, showError]);

  const handleReset = useCallback(() => {
    const init: Record<string, string> = {};
    formula.vars.forEach((v) => {
      if (v.def !== undefined) init[v.id] = String(v.def);
    });
    setInputs(init);
    onDraftChange?.(formula.id, init, false);
    setResult(null);
    setMultiResult(null);
    setError(null);
  }, [formula.id, formula.vars, onDraftChange]);

  const handleInputChange = useCallback((id: string, value: string) => {
    const next = { ...inputs, [id]: value };
    setInputs(next);
    onDraftChange?.(formula.id, next, true);
    setResult(null);
    setMultiResult(null);
    setError(null);
  }, [formula.id, inputs, onDraftChange]);

  const inputColClass =
    formula.vars.length === 1
      ? "single-col"
      : formula.vars.length <= 3
        ? ""
        : "three-col";

  return (
    <div
      className={`${styles.card} ${styles.cardInteractive} ${expanded ? styles.cardExpanded : ""}`}
    >
      {/* ── Header (entire card top clickable) ── */}
      <button
        id={headerId}
        className={styles.header}
        onClick={handleToggle}
        aria-expanded={expanded}
        aria-label={`${formula.title[lang]} — ${formula.cat[lang]}`}
        type="button"
      >
        <div className={styles.headerMain}>
          <div
            className={styles.cardIcon}
            style={{ background: iconBg }}
          >
            <IconComponent size={16} color="var(--primary)" />
          </div>
          <div className={styles.tileInfo}>
            <h3 className="tile-title">{formula.title[lang]}</h3>
            <p className="tile-desc">{formula.cat[lang]}</p>
          </div>
          <ChevronDown
            size={16}
            className={`${styles.chevron} ${expanded ? styles.chevronOpen : ""}`}
          />
        </div>

        <div className={styles.headerMeta}>
          <div className={styles.cardFormula}>{formulaPreview}</div>
          <div className={styles.cardTags}>
            <span className={styles.cardTag}>
              {levelMeta[formula.level]?.[lang] ?? formula.level}
            </span>
            {deptInfo && (
              <span className={styles.cardTag}>{deptInfo.label[lang]}</span>
            )}
          </div>
        </div>
      </button>

      {/* ── Expanded Content ── */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial="collapsed"
            animate="open"
            exit="collapsed"
            variants={{
              open: { height: "auto", opacity: 1 },
              collapsed: { height: 0, opacity: 0 },
            }}
            transition={{
              duration: 0.25,
              ease: [0.25, 1, 0.5, 1],
            }}
            className={styles.expandedFormula}
          >
            <div className={styles.divider} />

            {formula.disclaimer && (
              <p className={styles.disclaimer} role="note" data-testid="formula-disclaimer">
                {formula.disclaimer[lang]}
              </p>
            )}

            {formula.scope && (
              <p className={styles.scopeNote} data-testid="formula-scope">{formula.scope[lang]}</p>
            )}

            <form className={styles.content} onSubmit={(event) => {
              event.preventDefault();
              handleCalculate();
            }}>
              {/* Input fields */}
              <div className={`tile-input-row ${inputColClass}`}>
                {formula.vars.map((v) => {
                  const fieldId = `${formId}-input-${v.id}`;
                  const unitId = `${fieldId}-unit`;
                  const invalid = error?.fields.includes(v.id);
                  const describedBy = [v.u ? unitId : "", invalid ? errorId : ""].filter(Boolean).join(" ");
                  return (
                    <div className={styles.field} key={v.id}>
                      <div className={styles.inputLabel}>
                        <label htmlFor={fieldId}>{v.label[lang]}</label>{" "}
                        {v.u && <span id={unitId} className={styles.inputUnit}>({v.u})</span>}
                      </div>
                      <input
                        id={fieldId}
                        type="text"
                        inputMode="decimal"
                        className={`p-input${invalid ? ` ${styles.invalidInput}` : ""}`}
                        placeholder={v.placeholder?.[lang] ?? (v.def !== undefined ? String(v.def) : "")}
                        value={inputs[v.id] ?? ""}
                        onChange={(e) => handleInputChange(v.id, e.target.value)}
                        aria-invalid={invalid || undefined}
                        aria-describedby={describedBy || undefined}
                      />
                    </div>
                  );
                })}
              </div>

              {/* Calculate / Reset buttons */}
              <div className={styles.actions}>
                <button
                  className="p-calc-btn"
                  type="submit"
                  aria-label={`${uiTranslations.calculate[lang]} — ${formula.title[lang]}`}
                >
                  <Calculator size={16} aria-hidden="true" />
                  {uiTranslations.calculate[lang]}
                </button>
                <button
                  className={`p-calc-btn ${styles.btnSecondary}`}
                  onClick={handleReset}
                  type="button"
                  aria-label={`${uiTranslations.reset[lang]} — ${formula.title[lang]}`}
                >
                  <RotateCw size={16} aria-hidden="true" />
                  {uiTranslations.reset[lang]}
                </button>
              </div>

              {/* Error */}
              {error && (
                <div className={styles.errorBox} id={errorId} role="alert">
                  {errorFields && <strong>{errorFields}: </strong>}{error.message}
                </div>
              )}

              <div role="status" aria-atomic="true">
                {/* Multi-result */}
                {multiResult && !error && (
                  <div className={styles.multiResult}>
                    {Object.entries(multiResult).map(([key, val]) => (
                      <div className={`p-result ${styles.multiResultItem}`} key={key}>
                        <span className="p-result-label">
                          {formula.resultLabels?.[key]?.[lang] ?? key}
                        </span>
                        <span>{formatNum(val)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Single result */}
                {result !== null && !error && (
                  <div className={`p-result ${styles.singleResult}`}>
                    <span className="p-result-label">
                      {lang === "th" ? "ผลลัพธ์" : "Result"}
                    </span>
                    <span>
                      {result} {formula.unit}
                    </span>
                  </div>
                )}
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export const FormulaCard = React.memo(FormulaCardInner);
