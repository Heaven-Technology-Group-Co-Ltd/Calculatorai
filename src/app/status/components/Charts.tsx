"use client";

import { Activity, Zap } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { SERVICE_META } from "../constants";
import type { Range } from "../types";
import { statusRanges, statusText, type StatusLanguage } from "../status-language";
import styles from "../StatusClient.module.css";

const tooltipStyle = {
  background: "#242F35",
  border: "1px solid rgba(232,184,150,0.12)",
  borderRadius: 8,
  color: "var(--text)",
  fontSize: 13,
};

interface ChartsProps {
  chartPoints: Record<string, string | number | null>[];
  fullLabels: Map<string, string>;
  uptimeDomain: [number, number];
  hasUptime: boolean;
  hasLatency: boolean;
  range: Range;
  lang: StatusLanguage;
  historyError: string | null;
}

export function Charts({
  chartPoints,
  fullLabels,
  uptimeDomain,
  hasUptime,
  hasLatency,
  range,
  historyError,
  lang,
}: ChartsProps) {
  const t = (th: string, en: string) => statusText(lang, th, en);
  return (
    <div className={styles.charts}>
      {/* Uptime chart */}
      <div className={styles.panel}>
        <div className={styles.chartTitle}>
          <Activity size={16} color="var(--primary)" aria-hidden="true" focusable="false" />
          {t("เวลาที่พร้อมใช้งาน (%)", "Uptime %")}
        </div>
        <p className={styles.chartSubtitle}>
          {range === "24h" ? t("รายชั่วโมง ตามเวลาท้องถิ่น", "Hourly, local time") : t("รายวัน", "Daily")} · {statusRanges[lang][range]}
        </p>
        {historyError || !hasUptime ? (
          <div className={styles.chartEmpty}>
            <Activity size={20} className={styles.emptyIcon} aria-hidden="true" focusable="false" />
            {historyError ?? t("ยังไม่มีข้อมูลเวลาที่พร้อมใช้งาน", "No uptime data yet")}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={chartPoints}>
              <defs>
                <linearGradient id="uptimeGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#E8B896" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#E8B896" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="rgba(232,184,150,0.06)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                axisLine={{ stroke: "rgba(232,184,150,0.08)" }}
                tickLine={{ stroke: "rgba(232,184,150,0.25)" }}
                interval="preserveStartEnd"
                minTickGap={6}
              />
              <YAxis
                domain={uptimeDomain}
                tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                axisLine={false}
                tickLine={false}
                width={48}
                tickFormatter={(v) => `${v}%`}
              />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={(label) => fullLabels.get(label) ?? String(label)}
                formatter={(value) => [`${value}%`, t("เวลาที่พร้อมใช้งาน", "Uptime")]}
              />
              <Area
                type="monotone"
                dataKey="uptime"
                name={t("เวลาที่พร้อมใช้งาน", "Uptime")}
                stroke="#E8B896"
                strokeWidth={2}
                fill="url(#uptimeGradient)"
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Latency chart */}
      <div className={styles.panel}>
        <div className={styles.chartTitle}>
          <Zap size={16} color="var(--primary)" aria-hidden="true" focusable="false" />
          {t("เวลาตอบสนอง", "Response time")}
        </div>
        <p className={styles.chartSubtitle}>{t("เวลาตอบสนองเฉลี่ยต่อบริการ · มิลลิวินาที", "Avg latency per service · ms")}</p>
        {historyError || !hasLatency ? (
          <div className={styles.chartEmpty}>
            <Zap size={20} className={styles.emptyIcon} aria-hidden="true" focusable="false" />
            {historyError ?? t("ยังไม่มีข้อมูลเวลาตอบสนอง", "No latency data yet")}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={chartPoints}>
              <CartesianGrid stroke="rgba(232,184,150,0.06)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                axisLine={{ stroke: "rgba(232,184,150,0.08)" }}
                tickLine={{ stroke: "rgba(232,184,150,0.25)" }}
                interval="preserveStartEnd"
                minTickGap={6}
              />
              <YAxis
                tick={{ fontSize: 11, fill: "var(--text-secondary)" }}
                axisLine={false}
                tickLine={false}
                width={48}
                tickFormatter={(v) => `${v}`}
              />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={(label) => fullLabels.get(label) ?? String(label)}
                formatter={(value, name) => [
                  `${value} ms`,
                  String(name),
                ]}
              />
              <Legend wrapperStyle={{ fontSize: 11, color: "var(--text-secondary)" }} iconType="line" />
              {SERVICE_META.map((m) => (
                <Line
                  key={m.id}
                  type="monotone"
                  dataKey={m.id}
                  name={m.id === "nextjs" ? t("เซิร์ฟเวอร์แอป", m.label) : m.label}
                  stroke={m.color}
                  strokeWidth={2}
                  dot={chartPoints.length <= 8}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
