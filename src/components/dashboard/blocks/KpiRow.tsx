"use client";

import { Users, Percent, TrendingDown } from "lucide-react";
import { KpiCard } from "../ui/KpiCard";
import { Skeleton } from "../ui/Skeleton";
import { ErrorState } from "../ui/ErrorState";
import { useDashboardStats } from "../hooks/useDashboardStats";
import { useAnalytics } from "../hooks/useAnalytics";
import { useDashboardT } from "../i18n/useDashboardT";
import styles from "../styles/dashboard-blocks.module.css";

export function KpiRow() {
  const { t } = useDashboardT();
  const { data, error, isLoading, mutate } = useDashboardStats();
  const { data: sessionData, isLoading: sessionsLoading } = useAnalytics({ type: "sessions" });

  if (error) return <ErrorState message={t("dashboard.error.loadFailed")} onRetry={mutate} />;

  if (isLoading || sessionsLoading) {
    return (
      <div className={styles.kpiRow}>
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} variant="kpi" />
        ))}
      </div>
    );
  }

  return (
    <div className={styles.kpiRow}>
      <KpiCard
        icon={<Users size={16} />}
        label={t("dashboard.kpi.activeUsers")}
        value={data?.activeUsers ?? "—"}
        format="number"
        color="green"
        scope="selected"
      />
      <KpiCard
        icon={<Users size={16} />}
        label={t("dashboard.kpi.totalUsers")}
        value={data?.totalUsers ?? 0}
        format="number"
        color="blue"
        scope="allTime"
      />
      <KpiCard
        icon={<Percent size={16} />}
        label={t("dashboard.kpi.conversionRate")}
        value={sessionData?.conversionRate ?? "—"}
        format="percent"
        color="gold"
        scope="fixed7"
      />
      <KpiCard
        icon={<TrendingDown size={16} />}
        label={t("dashboard.kpi.bounceRate")}
        value={sessionData?.bounceRate ?? "—"}
        format="percent"
        color="pink"
        scope="fixed7"
      />
    </div>
  );
}
