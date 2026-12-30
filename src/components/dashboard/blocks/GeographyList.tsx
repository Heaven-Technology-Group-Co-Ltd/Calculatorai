"use client";

import { Panel } from "../ui/Panel";
import { Skeleton } from "../ui/Skeleton";
import { ScopeBadge } from "../ui/ScopeBadge";
import { ErrorState } from "../ui/ErrorState";
import { useTraffic } from "../hooks/useTraffic";
import styles from "../styles/dashboard-blocks.module.css";
import { useDashboardT } from "../i18n/useDashboardT";

export function GeographyList() {
  const { t } = useDashboardT();
  const { data, error, isLoading, mutate } = useTraffic({ days: 30 });
  const countries = (data?.geography ?? []).map(({ country, views }) => ({ name: country, value: views }));
  if (error) return <ErrorState message={t("dashboard.error.loadFailed")} onRetry={() => void mutate()} />;
  if (isLoading) return <Panel><Skeleton variant="panel" /></Panel>;
  if (!countries.length) return <Panel><div className={styles.emptyWrap}><p className={styles.emptyText}>{t("dashboard.geography.empty")}</p></div></Panel>;

  const maxVal = Math.max(...countries.map((c: { value: number }) => c.value));

  return (
    <Panel>
      <div className={styles.panelHeader}>
        <span className={styles.panelTitle}>{t("dashboard.geography.title")}</span>
        <ScopeBadge scope="fixed30" />
      </div>
      {countries.map((c: { name: string; value: number }, i: number) => (
        <div key={c.name || i} className={styles.countryRow}>
          <div className={styles.countryHeading}>
            <span>{c.name}</span>
            <span className={styles.countryValue}>{c.value.toLocaleString()}</span>
          </div>
          <div className={styles.countryTrack}>
            <div className={styles.countryFill} style={{ width: `${(c.value / maxVal) * 100}%` }} />
          </div>
        </div>
      ))}
    </Panel>
  );
}
