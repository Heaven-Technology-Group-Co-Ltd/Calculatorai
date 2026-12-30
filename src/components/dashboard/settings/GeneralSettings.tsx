"use client";

import { useEffect, useState } from "react";
import { apiGet, apiPost, ClientApiError } from "@/lib/api-client";
import { Panel } from "../ui/Panel";
import styles from "../styles/dashboard-settings.module.css";
import { useDashboardT } from "../i18n/useDashboardT";
import { useToast } from "@/components/ui/Toast";

type SaveState = "idle" | "saving" | "saved" | "error";
type LoadState = "loading" | "loaded" | "error";

interface GeneralSettingsProps { onDirtyChange?: (dirty: boolean) => void; }

export function GeneralSettings({ onDirtyChange }: GeneralSettingsProps) {
  const { t } = useDashboardT();
  const { showToast } = useToast();
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [state, setState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadedValues, setLoadedValues] = useState({ name: "", desc: "" });
  const dirty = (name !== loadedValues.name || desc !== loadedValues.desc) && loadState === "loaded";

  // Values live in site_settings; starting from empty state and saving would
  // overwrite the stored site name with a hardcoded default.
  useEffect(() => {
    let cancelled = false;
    apiGet<{ site_name?: string; description?: string }>("/api/settings")
      .then((settings) => {
        if (cancelled) return;
        if (typeof settings?.site_name === "string") { setName(settings.site_name); setLoadedValues((prev) => ({ ...prev, name: settings.site_name as string })); }
        if (typeof settings?.description === "string") { setDesc(settings.description); setLoadedValues((prev) => ({ ...prev, desc: settings.description as string })); }
        setLoadState("loaded");
      })
      .catch((err) => {
        if (!cancelled) {
          console.error("[GeneralSettings] Load failed:", err);
          setLoadState("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSave = async () => {
    setState("saving");
    setSaveError(null);
    try {
      await apiPost("/api/settings", {
        entries: [
          { key: "site_name", value: name },
          { key: "description", value: desc },
        ],
      });
      setLoadedValues({ name, desc });
      setState("saved");
      showToast(t("dashboard.toast.settingsSaved"));
    } catch (failure) {
      setSaveError(failure instanceof ClientApiError ? failure.message : null);
      setState("error");
    }
  };

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const markEdited = () => {
    if (state === "saved") setState("idle");
  };

  return (
    <Panel>
      <h3 className={`${styles.sectionTitle} ${styles.sectionTitleSpaced}`}>
        {t("dashboard.settings.general.title")}
      </h3>
      <div className={styles.formGroup}>
        <label className={styles.formLabel} htmlFor="general-site-name">{t("dashboard.settings.general.siteName")}</label>
        <input
          id="general-site-name"
          className={styles.formInput}
          value={name}
          onChange={(e) => { setName(e.target.value); markEdited(); }}
        />
      </div>
      <div className={styles.formGroup}>
        <label className={styles.formLabel} htmlFor="general-description">{t("dashboard.settings.general.description")}</label>
        <textarea
          id="general-description"
          placeholder={t("dashboard.settings.general.descriptionPlaceholder")}
          className={styles.formTextarea}
          rows={3}
          value={desc}
          onChange={(e) => { setDesc(e.target.value); markEdited(); }}
        />
      </div>
      {loadState === "error" && (
        <div role="alert" className={styles.loadError}>
          Failed to load current settings. Saving is disabled to prevent data loss.
        </div>
      )}
      <button className={styles.saveBtn} onClick={handleSave} disabled={loadState !== "loaded" || state === "saving" || !dirty}>
        {t("dashboard.common.save")}
      </button>
      {state === "saved" && <span role="status" className={`${styles.inlineState} ${styles.inlineSuccess}`}>Saved</span>}
      {state === "error" && <span role="alert" className={`${styles.inlineState} ${styles.inlineError}`}>{saveError ?? "Save failed"}</span>}
    </Panel>
  );
}
