"use client";

import type { ReactNode } from "react";
import type { FormulaDef, Lang, FormulaResult } from "@/types/formulas";
import { motion, AnimatePresence } from "framer-motion";
import { FormulaCard } from "./FormulaCard";
import { EmptyState } from "@/components/EmptyState";
import styles from "./FormulaGrid.module.css";

export type FormulaRestorations = Record<string, { revision: number; inputs: Record<string, string> | null }>;

export type FormulaDrafts = Record<string, { inputs: Record<string, string>; edited: boolean }>;
export const formulaHeaderId = (id: string) => `calculator-formula-${id}`;

interface FormulaGridProps {
  formulas: FormulaDef[];
  lang: Lang;
  showFormula?: boolean;
  onResult?: (result: FormulaResult) => void;
  restorationData?: FormulaRestorations;
  drafts?: FormulaDrafts;
  onDraftChange?: (id: string, inputs: Record<string, string>, edited: boolean) => void;
  emptyMessage?: string;
  emptyAction?: ReactNode;
}

export function FormulaGrid({
  formulas,
  lang,
  showFormula = true,
  onResult,
  restorationData,
  drafts,
  onDraftChange,
  emptyMessage = "No formulas found",
  emptyAction,
}: FormulaGridProps) {
  if (formulas.length === 0) {
    return <EmptyState message={emptyMessage} action={emptyAction} />;
  }

  return (
    <div className={styles.grid}>
      <AnimatePresence mode="popLayout">
        {formulas.map((f) => (
          <motion.div
            key={f.id}
            layout
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{
              opacity: { duration: 0.2 },
              layout: { type: "spring", stiffness: 300, damping: 32, mass: 0.8 },
              default: { duration: 0.25, ease: [0.25, 1, 0.5, 1] },
            }}
          >
            <FormulaCard
              key={restorationData?.[f.id]?.revision ?? 0}
              formula={f}
              lang={lang}
              showFormula={showFormula}
              onResult={onResult}
              initialInputs={drafts?.[f.id]?.inputs ?? restorationData?.[f.id]?.inputs ?? null}
              onDraftChange={onDraftChange}
              headerId={formulaHeaderId(f.id)}
            />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
