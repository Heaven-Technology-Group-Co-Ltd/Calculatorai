"use client";

import { useState, useCallback, useRef } from "react";
import { useDashboardT, type DashboardTKey } from "../i18n/useDashboardT";
import { GeneralSettings } from "../settings/GeneralSettings";
import { ProfileSettings } from "../settings/ProfileSettings";
import { SecuritySettings } from "../settings/SecuritySettings";
import { BillingSettings } from "../settings/BillingSettings";
import { WebhookManager } from "../settings/WebhookManager";
import styles from "../styles/dashboard-settings.module.css";

const TABS: { key: string; labelKey: DashboardTKey }[] = [
  { key: "General", labelKey: "dashboard.settings.general" },
  { key: "Profile", labelKey: "dashboard.settings.profile" },
  { key: "Security", labelKey: "dashboard.settings.security" },
  { key: "Billing", labelKey: "dashboard.settings.billing" },
  { key: "Webhooks", labelKey: "dashboard.settings.webhooks" },
];

export function SettingsPage() {
  const { t } = useDashboardT();
  const [active, setActive] = useState<string>("General");
  const [dirty, setDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const tabsRef = useRef<Array<HTMLButtonElement | null>>([]);

  const selectTab = useCallback((key: string) => { setActive(key); setDirty(false); setPendingTab(null); }, []);
  const requestTab = useCallback((key: string) => {
    if (key === active) return;
    if (dirty) { setPendingTab(key); return; }
    selectTab(key);
  }, [active, dirty, selectTab]);

  const onTabKeyDown = useCallback((event: React.KeyboardEvent, index: number) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const next = TABS[(index + direction + TABS.length) % TABS.length];
    tabsRef.current[(index + direction + TABS.length) % TABS.length]?.focus();
    requestTab(next.key);
  }, [requestTab]);

  return (
    <div className={styles.settingsLayout}>
      <div className={styles.settingsTabs} role="tablist" aria-label={t("dashboard.settings.tabsLabel")}>
        {TABS.map((tab, index) => (
          <button
            key={tab.key}
            ref={(el) => { tabsRef.current[index] = el; }}
            type="button"
            role="tab"
            id={`settings-tab-${tab.key}`}
            aria-selected={active === tab.key}
            aria-controls={`settings-panel-${tab.key}`}
            tabIndex={active === tab.key ? 0 : -1}
            className={`${styles.settingsTab} ${active === tab.key ? styles.settingsTabActive : ""}`}
            onClick={() => requestTab(tab.key)}
            onKeyDown={(event) => onTabKeyDown(event, index)}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>
      {pendingTab && (
        <div className={styles.settingsTabs} role="alert">
          <span>{t("dashboard.settings.unsavedWarning")}</span>
          <button type="button" className={styles.settingsTab} onClick={() => selectTab(pendingTab)}>{t("dashboard.settings.discardSwitch")}</button>
          <button type="button" className={styles.settingsTab} onClick={() => setPendingTab(null)}>{t("dashboard.common.cancel")}</button>
        </div>
      )}
      <div className={styles.settingsContent} id={`settings-panel-${active}`} role="tabpanel" aria-labelledby={`settings-tab-${active}`}>
        {active === "General" && <GeneralSettings onDirtyChange={setDirty} />}
        {active === "Profile" && <ProfileSettings onDirtyChange={setDirty} />}
        {active === "Security" && <SecuritySettings />}
        {active === "Billing" && <BillingSettings />}
        {active === "Webhooks" && <WebhookManager />}
      </div>
    </div>
  );
}
