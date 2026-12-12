"use client";

import { Server } from "lucide-react";
import { statusText, type StatusLanguage } from "../status-language";
import type { StatusData } from "../types";
import { formatTime } from "../utils";
import styles from "../StatusClient.module.css";

interface SystemInfoProps {
  status: StatusData;
  lang: StatusLanguage;
}

export function SystemInfo({ status, lang }: SystemInfoProps) {
  const rows = [
    { label: statusText(lang, "ตรวจเมื่อ", "Checked at"), value: formatTime(status.timestamp, lang) },
  ];

  return (
    <div className={styles.panel}>
      <div className={styles.chartTitle}>
        <Server size={16} color="var(--primary)" aria-hidden="true" focusable="false" />
        {statusText(lang, "ข้อมูลระบบ", "System info")}
      </div>
      <div className={styles.infoRows}>
        {rows.map((row) => (
          <div key={row.label} className={styles.infoRow}>
            <span className={styles.infoLabel}>{row.label}</span>
            <span className={styles.infoValue} title={row.value}>
              {row.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
