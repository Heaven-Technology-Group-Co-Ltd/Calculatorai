"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { apiPut, ClientApiError } from "@/lib/api-client";
import { Panel } from "../ui/Panel";
import styles from "../styles/dashboard-settings.module.css";
import { useDashboardT } from "../i18n/useDashboardT";
import { useToast } from "@/components/ui/Toast";

type SaveState = "idle" | "saving" | "saved" | "error";

interface ProfileSettingsProps { onDirtyChange?: (dirty: boolean) => void; }

export function ProfileSettings({ onDirtyChange }: ProfileSettingsProps) {
  const { t } = useDashboardT();
  const { showToast } = useToast();
  const { data: session, refetch } = authClient.useSession();
  const user = session?.user;
  const savedName = user?.name ?? "";
  const [draftName, setDraftName] = useState<string | null>(null);
  const [savedOverride, setSavedOverride] = useState<string | null>(null);
  const [state, setState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const name = draftName ?? savedOverride ?? savedName;
  const baseline = savedOverride ?? savedName;
  const trimmedName = name.trim();
  const nameRequired = user !== undefined && trimmedName.length === 0;
  const dirty = draftName !== null && trimmedName !== baseline && user !== undefined;
  const canSave = Boolean(user?.id) && dirty && !nameRequired && state !== "saving";

  const notifyDirty = (next: boolean) => {
    onDirtyChange?.(next);
  };

  const markEdited = (value: string) => {
    setDraftName(value);
    if (state === "saved") setState("idle");
    notifyDirty(value.trim() !== baseline && user !== undefined);
  };

  const handleSave = async () => {
    if (!user?.id || !canSave || !trimmedName) return;
    setState("saving");
    setSaveError(null);
    try {
      await apiPut(`/api/users/${user.id}`, { name: trimmedName });
      setSavedOverride(trimmedName);
      setDraftName(null);
      notifyDirty(false);
      setState("saved");
      showToast(t("dashboard.toast.settingsSaved"));
    } catch (failure) {
      setSaveError(failure instanceof ClientApiError ? failure.message : null);
      setState("error");
      return;
    }
    try {
      await refetch?.();
    } catch (refreshFailure) {
      console.warn("[ProfileSettings] session refresh failed:", refreshFailure);
    }
  };

  return (
    <Panel>
      <h3 className={`${styles.sectionTitle} ${styles.sectionTitleSpaced}`}>
        {t("dashboard.settings.profile.title")}
      </h3>
      <div className={styles.formGroup}>
        <label className={styles.formLabel} htmlFor="profile-display-name">{t("dashboard.settings.profile.displayName")}</label>
        <input
          id="profile-display-name"
          className={styles.formInput}
          value={name}
          placeholder={t("dashboard.settings.profile.displayNamePlaceholder")}
          autoComplete="name"
          onChange={(e) => markEdited(e.target.value)}
          aria-invalid={nameRequired}
          aria-describedby={nameRequired ? "profile-display-name-error" : undefined}
        />
        {nameRequired && (
          <div id="profile-display-name-error" role="alert" className={`${styles.formHint} ${styles.inlineError}`}>
            {t("dashboard.settings.profile.nameRequired")}
          </div>
        )}
      </div>
      <div className={styles.formGroup}>
        <label className={styles.formLabel} htmlFor="profile-email">{t("dashboard.settings.profile.email")}</label>
        <input
          id="profile-email"
          className={styles.formInput}
          value={user?.email ?? ""}
          placeholder={t("dashboard.settings.profile.emailPlaceholder")}
          type="email"
          readOnly
          aria-describedby="profile-email-hint"
        />
        <div id="profile-email-hint" className={styles.formHint}>{t("dashboard.settings.profile.emailHint")}</div>
      </div>
      <button className={styles.saveBtn} type="button" onClick={() => void handleSave()} disabled={!canSave}>
        {t("dashboard.common.save")}
      </button>
      {state === "saved" && <span role="status" className={`${styles.inlineState} ${styles.inlineSuccess}`}>{t("dashboard.settings.profile.saved")}</span>}
      {state === "error" && <span role="alert" className={`${styles.inlineState} ${styles.inlineError}`}>{saveError ?? t("dashboard.settings.profile.saveFailed")}</span>}
    </Panel>
  );
}
