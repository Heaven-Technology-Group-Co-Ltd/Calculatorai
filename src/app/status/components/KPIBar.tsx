"use client";

import { AlertTriangle, CheckCircle, Zap, type LucideIcon } from "lucide-react";
import { statusText, type StatusLanguage } from "../status-language";
import type { RangeStats } from "../types";
import styles from "../StatusClient.module.css";

interface KPIBarProps {
  lang?: StatusLanguage;
  stats: RangeStats;
  incidentCount: number | null;
}

export function KPIBar({ stats, incidentCount, lang = "en" }: KPIBarProps) {
  const items: { icon: LucideIcon; label: string; value: string; color: string }[] = [
    {
      icon: CheckCircle,
      label: statusText(lang, "เวลาที่พร้อมใช้งาน", "Uptime"),
      value: stats.uptimePct !== null ? `${stats.uptimePct.toFixed(1)}%` : statusText(lang, "ไม่มีข้อมูล", "No data"),
      color: stats.uptimePct === null ? "var(--text-secondary)" : "var(--success)",
    },
    { icon: Zap, label: statusText(lang, "เวลาตอบสนองเฉลี่ย", "Avg latency"), value: `${stats.avgLatencyMs}ms`, color: "var(--primary)" },
    {
      icon: AlertTriangle,
      label: statusText(lang, "เหตุขัดข้อง", "Incidents"),
      value: incidentCount === null ? statusText(lang, "ไม่มีข้อมูล", "No data") : String(incidentCount),
      color: incidentCount !== null && incidentCount > 0 ? "var(--error)" : "var(--text-secondary)",
    },
  ];

  return (
    <div className={styles.kpis}>
      {items.map((k) => (
        <div key={k.label} className={`${styles.panel} ${styles.kpiCard}`}>
          <div className={styles.kpiLabel}>
            <k.icon size={14} color={k.color} />
            {k.label}
          </div>
          <div className={styles.kpiValue}>{k.value}</div>
        </div>
      ))}
    </div>
  );
}
