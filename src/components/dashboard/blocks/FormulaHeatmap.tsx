"use client";

import { useState, type CSSProperties } from "react";
import { Grid, type CellComponentProps } from "react-window";
import { Panel } from "../ui/Panel";
import { Skeleton } from "../ui/Skeleton";
import { ScopeBadge } from "../ui/ScopeBadge";
import { ErrorState } from "../ui/ErrorState";
import { useAnalytics, type FormulaUsageItem } from "../hooks/useAnalytics";
import { useDashboardT } from "../i18n/useDashboardT";
import styles from "../styles/dashboard-blocks.module.css";

const CELL_SIZE = 80;
const COLUMN_COUNT = 8;

interface HeatmapCellProps {
  formulas: FormulaUsageItem[];
  topCount: number;
}

function HeatmapCell({
  columnIndex,
  rowIndex,
  style,
  formulas,
  topCount,
}: CellComponentProps<HeatmapCellProps>) {
  const idx = rowIndex * COLUMN_COUNT + columnIndex;
  const f = formulas[idx];
  if (!f) return <div style={style} />;
  const intensity = Math.min((f.count / (topCount || 1)) * 100, 100);
  return (
    <div
      style={{
        ...style,
        "--cell-intensity": intensity,
      } as CSSProperties}
      className={styles.heatmapCell}
      title={`${f.name}: ${f.count}`}
      role="img"
      aria-label={`${f.name}: ${f.count}`}
    >
      <span className={styles.heatmapName}>{f.name}</span>
      <span className={styles.heatmapCount}>{f.count}</span>
    </div>
  );
}

export function FormulaHeatmap() {
  const [showAll, setShowAll] = useState(false);
  const { t } = useDashboardT();
  const { data, error, isLoading, mutate } = useAnalytics({ type: "sessions" });
  const formulas = data?.formulas ?? [];

  if (error) return <ErrorState message={t("dashboard.error.loadFailed")} onRetry={() => void mutate()} />;
  if (isLoading) return <Panel><Skeleton variant="panel" /></Panel>;
  if (!formulas.length) return <Panel><div className={styles.emptyWrap}><p className={styles.emptyText}>{t("dashboard.heatmap.empty")}</p></div></Panel>;

  const displayFormulas = showAll ? formulas : formulas.slice(0, 50);
  const rowCount = Math.ceil(displayFormulas.length / COLUMN_COUNT);

  return (
    <Panel>
      <div className={styles.panelHeader}>
        <span className={styles.panelHeading}>
          <span className={styles.panelTitle}>{t("dashboard.formula.heatmap")}</span>
          <ScopeBadge scope="fixed7" />
        </span>
        {formulas.length > 50 && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className={`${styles.panelAction} ${styles.panelActionButton}`}
            aria-label={showAll ? t("dashboard.formula.showTop50") : `${t("dashboard.formula.showAll")} (${formulas.length})`}
          >
            {showAll ? t("dashboard.formula.showTop50") : `${t("dashboard.formula.showAll")} (${formulas.length})`}
          </button>
        )}
      </div>
      <div style={{ height: Math.min(rowCount * CELL_SIZE, 320) }}>
        <Grid
          columnCount={COLUMN_COUNT}
          columnWidth={CELL_SIZE}
          rowCount={rowCount}
          rowHeight={CELL_SIZE}
          cellProps={{ formulas: displayFormulas, topCount: formulas[0]?.count || 1 }}
          cellComponent={HeatmapCell}
        />
      </div>
    </Panel>
  );
}
