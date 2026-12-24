"use client";

import { statusText, type StatusLanguage } from "../status-language";
import { SERVICE_META, STATUS_COLOR, STATUS_LABEL } from "../constants";
import type { ServiceCheck } from "../types";
import styles from "../StatusClient.module.css";

interface ServiceCardProps {
  id: string;
  lang: StatusLanguage;
  check: ServiceCheck | undefined;
  uptimePct: number | null;
}

export function ServiceCard({ id, check, uptimePct, lang }: ServiceCardProps) {
  const meta = SERVICE_META.find((m) => m.id === id);
  if (!meta) return null;

  const st = check?.status ?? "unknown";
  const color = STATUS_COLOR[st];
  const Icon = meta.icon;
  const label = statusText(lang, { ok: "ทำงานปกติ", degraded: "ทำงานช้าลง", error: "ขัดข้อง", unknown: "ไม่ทราบสถานะ" }[st], STATUS_LABEL[st]);

  return (
    <div
      className={styles.serviceCard}
      style={{ "--service-color": meta.color } as React.CSSProperties}
    >
      <div className={styles.serviceHeader}>
        <span className={styles.serviceIcon}>
          <Icon size={20} aria-hidden="true" focusable="false" />
        </span>
        <div className={styles.serviceText}>
          <div className={styles.serviceName}>{id === "nextjs" ? statusText(lang, "เซิร์ฟเวอร์แอป", meta.label) : meta.label}</div>
          <div className={styles.serviceHint} lang="en">{meta.hint}</div>
        </div>
        <span
          className={styles.serviceDot}
          title={label}
          style={{ "--status-color": color } as React.CSSProperties}
        />
      </div>
      <div className={styles.serviceStatus} style={{ "--status-color": color } as React.CSSProperties}>
        {label}
        {st === "ok" && uptimePct !== null && uptimePct < 99 && <span className={styles.serviceMessage}> {statusText(lang, "เวลาที่พร้อมใช้งานต่ำกว่า 99%", "Rolling uptime below 99%")}</span>}
        {check?.message ? (
          <span className={styles.serviceMessage} title={check.message} lang="en">
            {check.message}
          </span>
        ) : null}
      </div>
      <div className={styles.serviceFooter}>
        <span className={styles.serviceLatency}>{check && st !== "unknown" ? `${check.latencyMs}ms` : "—"}</span>
        <span className={styles.serviceUptime}>
          {uptimePct !== null ? `${uptimePct.toFixed(1)}%` : "—"}
        </span>
      </div>
    </div>
  );
}
