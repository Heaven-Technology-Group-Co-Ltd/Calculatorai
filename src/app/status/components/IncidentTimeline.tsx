"use client";

import { AlertTriangle, CheckCircle } from "lucide-react";
import { statusRanges, statusText, type StatusLanguage } from "../status-language";
import { SERVICE_META } from "../constants";
import type { Incident, Range } from "../types";
import styles from "../StatusClient.module.css";

interface IncidentTimelineProps {
  incidents: Incident[];
  range: Range;
  lang: StatusLanguage;
  hasHistory: boolean;
}

export function IncidentTimeline({ incidents, range, lang, hasHistory }: IncidentTimelineProps) {
  return (
    <div className={styles.panel}>
      <div className={styles.chartTitle}>
        <AlertTriangle size={16} color="var(--primary)" aria-hidden="true" focusable="false" />
        {statusText(lang, "ประวัติเหตุขัดข้อง", "Incident timeline")}
        <span className={styles.incidentCount}>{hasHistory || incidents.length > 0 ? incidents.length : "—"}</span>
      </div>
      {incidents.length === 0 ? (
        <div className={styles.incidentNone}>
          {hasHistory && <CheckCircle size={16} aria-hidden="true" focusable="false" /> }
          {hasHistory ? statusText(lang, `ไม่พบเหตุขัดข้องในช่วง ${statusRanges.th[range]} ที่ผ่านมา`, `No incidents in the last ${range}.`) : statusText(lang, "ไม่มีข้อมูลเพียงพอที่จะสรุปเหตุขัดข้อง", "Not enough history to determine incidents.")}
        </div>
      ) : (
        <div className={styles.incidentList}>
          {incidents.map((inc, i) => (
            <div
              key={inc.id}
              className={`${styles.incidentItem} ${i < incidents.length - 1 ? styles.incidentItemBorder : ""}`}
              style={{ "--incident-color": inc.kind === "error" ? "var(--error)" : "var(--warning)" } as React.CSSProperties}
            >
              <div className={styles.incidentBody}>
                <div className={styles.incidentHeader}>
                  <strong className={styles.incidentService}>
                    {SERVICE_META.find((m) => m.id === inc.service)?.label ?? inc.service}
                  </strong>
                  <span className={styles.incidentBadge}>
                    {inc.kind === "error" ? statusText(lang, "ขัดข้อง", "Outage") : statusText(lang, "ทำงานช้าลง", "Degraded")}
                  </span>
                  {inc.id.startsWith("live-") && (
                    <span className={`${styles.incidentOngoing} ${styles.pulse}`}>{statusText(lang, "ยังไม่สิ้นสุด", "ONGOING")}</span>
                  )}
                </div>
                <div className={styles.incidentMessage} lang={inc.messageLang}>{inc.message}</div>
              </div>
              <div className={styles.incidentTime}>
                {new Date(inc.time).toLocaleString(lang, {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
