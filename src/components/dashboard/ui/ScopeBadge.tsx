"use client";

import { useDashboardContext } from "../DashboardProvider";
import { useDashboardT, type DashboardTKey } from "../i18n/useDashboardT";
import styles from "../styles/dashboard-blocks.module.css";

export type MetricScope =
  | "selected"
  | "fixed7"
  | "fixed30"
  | "calendar7"
  | "allTime"
  | "live5m"
  | "latest6";

const FIXED_KEYS: Record<Exclude<MetricScope, "selected">, DashboardTKey> = {
  fixed7: "dashboard.scope.fixed7",
  fixed30: "dashboard.scope.fixed30",
  calendar7: "dashboard.scope.calendar7",
  allTime: "dashboard.scope.allTime",
  live5m: "dashboard.scope.live5m",
  latest6: "dashboard.scope.latest6",
};

/** Visible ownership of each metric: the global filter or the widget's fixed clock. */
export function ScopeBadge({ scope }: { scope: MetricScope }) {
  const { t } = useDashboardT();
  const { dateRange } = useDashboardContext();
  const days = dateRange === "7d" ? 7 : dateRange === "30d" ? 30 : dateRange === "90d" ? 90 : null;
  const label = scope === "selected"
    ? days === null ? t("dashboard.scope.custom") : t("dashboard.scope.selected", { days })
    : t(FIXED_KEYS[scope]);
  return <span className={styles.scopeBadge} data-scope={scope}>{label}</span>;
}
