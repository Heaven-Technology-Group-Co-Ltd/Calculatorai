"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, CheckCircle, Clock, RefreshCw, Wrench } from "lucide-react";
import useSWR from "swr";
import { useLanguage } from "@/lib/LanguageContext";
import { PageLanguageNotice } from "@/components/features/language/PageLanguageNotice";
import { statusRanges, statusText } from "./status-language";
import { LiveRegion } from "@/components/LiveRegion";
import { fetcher } from "@/lib/fetcher";
import { RANGES, SERVICE_META } from "./constants";
import type { HistoryData, Range, StatusData } from "./types";
import { deriveStatusModel } from "@/lib/status/status-model";
import { Charts } from "./components/Charts";
import { IncidentTimeline } from "./components/IncidentTimeline";
import { KPIBar } from "./components/KPIBar";
import { ServiceCard } from "./components/ServiceCard";
import { SystemInfo } from "./components/SystemInfo";
import { StatusSkeleton } from "./StatusSkeleton";
import styles from "./StatusClient.module.css";

const REFRESH_INTERVAL_MS = 60_000;

export function getSnapshotAgeSeconds(observedAt: string | null | undefined, nowMs: number | null): number | null {
  if (nowMs === null || !observedAt) return null;
  const observedMs = new Date(observedAt).getTime();
  return Number.isFinite(observedMs) ? Math.max(0, Math.round((nowMs - observedMs) / 1000)) : null;
}

function subscribeSecondClock(onTick: () => void) {
  const timer = setInterval(onTick, 1000);
  return () => clearInterval(timer);
}

function getCurrentSecond() {
  return Math.floor(Date.now() / 1000);
}

function getServerSecond() {
  return null;
}

export function StatusClient() {
  const { language } = useLanguage();
  const lang = language === "th" ? "th" : "en";
  const t = (th: string, en: string) => statusText(lang, th, en);
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialRange = (["24h", "7d", "30d"].includes(searchParams?.get("range") ?? "") ? searchParams?.get("range") : "24h") as Range;
  const [range, setRangeState] = useState<Range>(initialRange);
  const currentSecond = useSyncExternalStore(subscribeSecondClock, getCurrentSecond, getServerSecond);
  const setRange = useCallback((next: Range) => {
    setRangeState(next);
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.set("range", next);
    router.replace(`/status?${params.toString()}`, { scroll: false });
  }, [router, searchParams]);
  // SWR owns the fetch lifecycle (mount, range change, hourly refresh, focus
  // revalidation), so the page keeps no effect-driven state machine.
  const {
    data: status,
    error: statusFetchError,
    isLoading,
    isValidating,
    mutate: refreshStatus,
  } = useSWR<StatusData>("/api/status", fetcher, {
    refreshInterval: REFRESH_INTERVAL_MS,
    keepPreviousData: true,
  });
  const {
    data: history,
    error: historyFetchError,
    isValidating: historyValidating,
    mutate: refreshHistory,
  } = useSWR<HistoryData>(`/api/status/history?range=${range}`, fetcher, {
    refreshInterval: REFRESH_INTERVAL_MS,
    keepPreviousData: true,
  });

  const currentHistory = history?.range === range ? history : undefined;
  const historyHasSamples = currentHistory?.series.some(({ services }) =>
    Object.values(services).some(sample => (sample?.checks ?? 0) > 0),
  ) ?? false;
  const refreshing = isValidating || historyValidating;
  // The API timestamp is response time, not the age of the underlying probes.
  const responseTimestamp = status?.timestamp;
  const receivedDate = responseTimestamp ? new Date(responseTimestamp) : null;
  const time = receivedDate && Number.isFinite(receivedDate.getTime())
    ? receivedDate.toLocaleString(lang, { dateStyle: "medium", timeStyle: "short" })
      + " · " + new Intl.DateTimeFormat().resolvedOptions().timeZone
    : null;
  const observedDate = status?.observedAt ? new Date(status.observedAt) : null;
  const observedValid = observedDate && Number.isFinite(observedDate.getTime());
  const snapshotAgeSeconds = observedValid ? getSnapshotAgeSeconds(status?.observedAt, currentSecond === null ? null : currentSecond * 1000) : null;
  const snapshotIsStale = status?.stale === true || (snapshotAgeSeconds !== null && snapshotAgeSeconds > 180);
  const observedTime = observedValid
    ? observedDate.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : null;
  const liveNotice = statusFetchError
    ? status
      ? t("รีเฟรชสถานะล่าสุดไม่สำเร็จ กำลังแสดงข้อมูลที่ได้รับก่อนหน้า", "Live refresh failed. Showing the previous snapshot.")
      : t("โหลดสถานะล่าสุดไม่สำเร็จ ยังไม่ทราบสถานะระบบ", "Could not load live status. System status is unknown.")
    : isLoading && !status
      ? t("กำลังโหลดสถานะล่าสุด…", "Loading live status…")
      : null;
  const historyNotice = historyFetchError
    ? currentHistory
      ? t("รีเฟรชประวัติไม่สำเร็จ กำลังแสดงประวัติเดิมของช่วงนี้", "History refresh failed. Showing previous data for this range.")
      : t("โหลดประวัติช่วงที่เลือกไม่สำเร็จ", "Could not load history for the selected range.")
    : !currentHistory && historyValidating
      ? t("กำลังโหลดประวัติช่วงที่เลือก…", "Loading history for the selected range…")
      : !currentHistory
        ? t("ยังไม่มีประวัติของช่วงที่เลือก", "History is unavailable for the selected range.")
        : null;
  const announcement = [liveNotice, historyNotice].filter(Boolean).join(" ") || null;

  const refresh = useCallback(() => {
    // Never latch: SWR dedupes concurrent mutates, so a stale in-flight
    // validation (e.g. retry backoff after a 5xx) must not block another try.
    void refreshStatus();
    void refreshHistory();
  }, [refreshStatus, refreshHistory]);

  const overall = status?.stats[range];

  const { chartPoints, fullLabels, incidents, serviceSummaries, failing, healthyCount, banner: bannerState, hasUptime, hasLatency, uptimeDomain } = useMemo(
    () => deriveStatusModel(status, history, range, lang), [status, history, range, lang],
  );

  const banners = {
    unknown: { color: "var(--text-secondary)", surface: "transparent", border: "var(--warning-border)", title: t("ยังไม่ทราบสถานะระบบ", "System status unknown"), icon: Clock },
    maintenance: { color: "var(--warning)", surface: "var(--warning-bg)", border: "var(--warning-border)", title: t("ปิดปรับปรุงระบบ", "Maintenance Mode"), icon: Wrench },
    operational: { color: "var(--success)", surface: "var(--success-bg)", border: "var(--success-border)", title: t("ทุกระบบทำงานตามปกติ", "All Systems Operational"), icon: CheckCircle },
    outage: { color: "var(--error)", surface: "var(--error-bg)", border: "var(--error-border)", title: t("บางบริการขัดข้อง", "Partial Outage"), icon: AlertTriangle },
    degraded: { color: "var(--warning)", surface: "var(--warning-bg)", border: "var(--warning-border)", title: t("ระบบทำงานช้ากว่าปกติ", "Degraded Performance"), icon: AlertTriangle },
  };
  const banner = banners[bannerState];
  const BannerIcon = banner.icon;
  const initialLoading = isLoading && !status;

  return (
    <div className={styles.container} lang={lang}>
      <PageLanguageNotice language={language} />
      <LiveRegion message={announcement} />
      {/* Header */}
      <div className={styles.backLinkWrap}>
        <Link
          href="/"
          className={styles.backLink}
        >
          <ArrowLeft size={16} aria-hidden="true" focusable="false" />
          {t("กลับหน้าเครื่องคำนวณ", "Back to App")}
        </Link>
      </div>
      <div className={`${styles.head} ${styles.fade}`}>
        <div>
          <h1 className={styles.title}>{t("สถานะระบบ", "System Status")}</h1>
          <p className={styles.subtitle}>
            <Clock size={16} aria-hidden="true" focusable="false" />
            {time ? (
              <span>{t("เวลาตอบกลับล่าสุด", "Last status response at")} <time dateTime={responseTimestamp}>{time}</time></span>
            ) : t("ยังไม่ได้รับข้อมูลสถานะ", "No status response received yet")}
            {refreshing ? t(" · กำลังอัปเดต…", " · refreshing…") : t(" · อัปเดตอัตโนมัติทุก 60 วินาที", " · auto-refresh every 60s")}
            {snapshotAgeSeconds !== null ? t(` · ข้อมูลเมื่อ ${snapshotAgeSeconds} วินาทีที่แล้ว`, ` · snapshot ${snapshotAgeSeconds}s ago`) : ""}
          </p>
        </div>
        <div className={styles.headerActions}>
          <div
            className={styles.tabs}
            role="tablist"
            aria-label={t("ช่วงเวลา", "Time range")}
          >
            {RANGES.map((r, index) => (
              <button
                key={r.id}
                id={`status-range-tab-${r.id}`}
                type="button"
                role="tab"
                aria-selected={range === r.id}
                aria-controls="status-range-panel"
                tabIndex={range === r.id ? 0 : -1}
                className={`${styles.tab} ${range === r.id ? styles.tabActive : ""}`}
                onClick={() => setRange(r.id)}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                  event.preventDefault();
                  const direction = event.key === "ArrowRight" ? 1 : -1;
                  const nextRange = RANGES[(index + direction + RANGES.length) % RANGES.length].id;
                  setRange(nextRange);
                  document.getElementById(`status-range-tab-${nextRange}`)?.focus();
                }}
              >
                {statusRanges[lang][r.id]}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={styles.refreshBtn}
            onClick={refresh}
            aria-label={t("อัปเดตสถานะ", "Refresh status")}
            aria-busy={refreshing}
          >
            <RefreshCw size={16} className={refreshing ? styles.spin : ""} aria-hidden="true" focusable="false" />
            {liveNotice || historyFetchError ? t("ลองอีกครั้ง", "Retry") : t("อัปเดต", "Refresh")}
          </button>
        </div>
      </div>

      {liveNotice && <p className={styles.dataNotice}>{liveNotice}</p>}
      {snapshotIsStale && (
        <p className={styles.dataNotice} role="alert">
          {t(
            `ข้อมูลสถานะอาจล่าช้า (บันทึกเมื่อ ${observedTime ?? "ไม่ทราบเวลา"})`,
            `Status data may be stale (snapshot recorded ${observedTime ?? "at an unknown time"})`,
          )}
        </p>
      )}

      {/* Maintenance notice */}
      {status?.maintenanceMode && status.maintenanceMessage && (
        <div className={`${styles.maintenance} ${styles.fade}`}>
          <Wrench size={16} aria-hidden="true" focusable="false" />
          <span>{status.maintenanceMessage}</span>
        </div>
      )}

      {initialLoading && <StatusSkeleton />}
      {/* Overall banner */}
      {!initialLoading && (<div
        className={`${styles.banner} ${styles.fade}`}
        style={
          {
            "--banner-color": banner.color,
            "--banner-surface": banner.surface,
            "--banner-border": banner.border,
            "--banner-glow": banner.surface,
          } as React.CSSProperties
        }
      >
        <span className={styles.bannerIcon}>
          <BannerIcon size={20} color={banner.color} aria-hidden="true" focusable="false" />
          <span className={`${styles.bannerPulse} ${styles.pulse}`} style={{ background: banner.color }} aria-hidden="true" />
        </span>
        <div className={styles.bannerText}>
          <h2 className={styles.bannerTitle}>
            {status && statusFetchError ? t(`ข้อมูลก่อนหน้า: ${banner.title}`, `Previous snapshot: ${banner.title}`) : banner.title}
          </h2>
          <p className={styles.bannerSubtitle}>
            {!status
              ? t("สถานะรายบริการยังไม่ยืนยัน", "Service health has not been verified")
              : statusFetchError
                ? t("สถานะจากข้อมูลที่ได้รับก่อนหน้า", "Health reported by the previous snapshot")
                : failing.length === 0
              ? t(`${healthyCount} บริการทำงานปกติ · ตรวจใน ${status?.totalLatencyMs ?? 0} มิลลิวินาที`, `${healthyCount} services healthy · checked in ${status?.totalLatencyMs ?? 0}ms`)
              : t(`${failing.length} บริการได้รับผลกระทบ: ${failing.join(", ")}`, `${failing.length} service${failing.length > 1 ? "s" : ""} affected: ${failing.join(", ")}`)}
          </p>
        </div>
        {overall && (
          <div className={styles.bannerUptime}>
            <div className={styles.bannerUptimeValue}>
              {overall.uptimePct !== null ? `${overall.uptimePct.toFixed(1)}%` : t("ไม่มีข้อมูล", "No data")}
            </div>
            <div className={styles.bannerUptimeLabel}>{t("เวลาที่พร้อมใช้งาน", "Uptime")} · {statusRanges[lang][range]}</div>
          </div>
        )}
      </div>)}

      {/* KPI row */}
      {!initialLoading && overall && <KPIBar lang={lang} stats={overall} incidentCount={historyHasSamples ? incidents.length : null} />}

      {/* Service cards */}
      {!initialLoading && (<section className={styles.fade}>
        <h3 className={styles.sectionTitle}>{t("บริการ", "Services")}</h3>
        <div className={styles.services}>
          {SERVICE_META.map((m) => (
            <ServiceCard
              key={m.id}
              lang={lang}
              id={m.id}
              check={status?.checks[m.id]}
              uptimePct={serviceSummaries.find(service => service.service === m.id)?.uptimePct ?? null}
            />
          ))}
        </div>
      </section>)}

      {/* Charts */}
      <div
        className={styles.fade}
        role="tabpanel"
        id="status-range-panel"
        aria-labelledby={`status-range-tab-${range}`}
        tabIndex={0}
      >
        {historyNotice && <p className={styles.dataNotice}>{historyNotice}</p>}
        {currentHistory && <p className={styles.historySummary}>
          {historyHasSamples
            ? t(`ช่วง ${statusRanges.th[range]}: ${incidents.length} รายการในไทม์ไลน์`,
                `${statusRanges.en[range]}: ${incidents.length} timeline entries`)
            : t("ยังไม่มีผลตรวจในช่วงที่เลือก", "No check samples in the selected range.")}
        </p>}
        {currentHistory && <Charts
          lang={lang}
          chartPoints={chartPoints}
          fullLabels={fullLabels}
          uptimeDomain={uptimeDomain}
          hasUptime={hasUptime}
          hasLatency={hasLatency}
          range={range}
        />}
      </div>

      {/* Incidents + system info */}
      <div className={`${styles.bottom} ${styles.fade}`}>
        <IncidentTimeline lang={lang} incidents={incidents} range={range} hasHistory={historyHasSamples} />
        {status && <SystemInfo lang={lang} status={status} />}
      </div>
    </div>
  );
}
