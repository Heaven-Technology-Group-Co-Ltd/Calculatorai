"use client";

import React, { useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { motion } from "framer-motion";
import { Lock, Eye, EyeOff, Loader2, CheckCircle, ArrowLeft } from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";
import { apiPost, ClientApiError } from "@/lib/api-client";
import { PASSWORD_POLICY, isWithinPasswordByteLimit } from "@/lib/validation/vocabulary";
import styles from "./ResetPassword.module.css";
import { accountText } from "@/lib/account-copy";
import { FormField } from "@/components/ui/FormField";

type ResetField = "new" | "confirm";

const fadeSlideUp = {
  hidden: { opacity: 0, y: 20 },
  visible: (i: number) => ({ opacity: 1, y: 0, transition: { delay: i * 0.08, duration: 0.35 } }),
};

export default function ResetPasswordClient() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const email = searchParams.get("email") ?? "";
  const { t, language } = useLanguage();

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<{ message: string; field?: ResetField } | null>(null);

  if (!token || !email) {
    return (
      <div className={styles.shell}>
        <motion.div className={styles.card} variants={fadeSlideUp} custom={0} initial="hidden" animate="visible">
          <div className={styles.errorIcon}>!</div>
          <h2 className={styles.errorTitle}>{t("resetPasswordInvalid")}</h2>
          <Link href="/login" className={styles.backLink}>
            <ArrowLeft size={16} /> {t("signUpSignIn")}
          </Link>
        </motion.div>
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const fieldError = (field: ResetField, message: string) => {
      setError({ field, message });
      e.currentTarget.querySelector<HTMLInputElement>(`#reset-${field}-password`)?.focus();
    };
    if (!password) return fieldError("new", accountText(language, "required"));
    if (password.length < PASSWORD_POLICY.minChars) return fieldError("new", accountText(language, "passwordMin"));
    if (!isWithinPasswordByteLimit(password)) return fieldError("new", accountText(language, "passwordMax"));
    if (!confirmPassword) return fieldError("confirm", accountText(language, "required"));
    if (password !== confirmPassword) return fieldError("confirm", t("signUpPasswordMismatch"));

    setSubmitting(true);
    try {
      await apiPost("/api/auth/reset-password", { token, email, password });
      setSuccess(true);
    } catch (err) {
      setError({ message: err instanceof ClientApiError && err.status === 400 && err.message === "Invalid or expired reset link"
        ? t("resetPasswordInvalid")
        : accountText(language, "requestFailed") });
    } finally {
      setSubmitting(false);
    }
  }

  if (success) {
    return (
      <div className={styles.shell}>
        <motion.div className={styles.card} variants={fadeSlideUp} custom={0} initial="hidden" animate="visible">
          <div role="status">
            <CheckCircle size={48} className={styles.successIcon} aria-hidden="true" focusable="false" />
            <h1 className={styles.successTitle}>{t("resetPasswordSuccess")}</h1>
          </div>
          <p className={styles.successDesc}>{t("resetPasswordSuccessDesc")}</p>
          <Link href="/login" className={`${styles.submitBtn} ${styles.backLink}`}>
            {t("signUpSignIn")}
          </Link>
        </motion.div>
      </div>
    );
  }

  return (
    <div className={styles.shell}>
      <motion.div className={styles.card} variants={fadeSlideUp} custom={0} initial="hidden" animate="visible">
        <div className={styles.header}>
          <h1 className={styles.title}>{t("resetPasswordSubmit")}</h1>
          <p className={styles.subtitle}>{t("resetPasswordSubtitle")}</p>
        </div>

        {error && (
          <div id="reset-form-error" role="alert" className={`${styles.messageBox} ${styles.messageError}`}>{error.message}</div>
        )}

        <form noValidate onSubmit={handleSubmit} className={styles.form}>
          <FormField
            id="reset-new-password"
            required
            hint={accountText(language, "passwordHint")}
            label={<><Lock size={16} aria-hidden="true" focusable="false" />{t("signUpPasswordLabel")}</>}
            labelClassName={styles.label}
            fieldClassName={styles.inputGroup}
            className={styles.input}
            invalid={error?.field === "new"}
            describedById={error?.field === "new" ? "reset-form-error" : undefined}
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => { setPassword(e.target.value); setError(null); }}
            placeholder={t("signUpPasswordPlaceholder")}
            autoComplete="new-password"
            endAdornment={<button
              type="button"
              className={styles.passwordAdornment}
              onClick={() => setShowPassword(!showPassword)}
              aria-label={t(showPassword ? "hidePassword" : "showPassword")}
              aria-pressed={showPassword}
            >
              {showPassword ? <EyeOff size={16} aria-hidden="true" focusable="false" /> : <Eye size={16} aria-hidden="true" focusable="false" />}
            </button>}
          />

          <FormField
            id="reset-confirm-password"
            required
            hint={accountText(language, "confirmHint")}
            label={<><Lock size={16} aria-hidden="true" focusable="false" />{t("signUpConfirmPasswordLabel")}</>}
            labelClassName={styles.label}
            fieldClassName={styles.inputGroup}
            className={styles.input}
            invalid={error?.field === "confirm"}
            describedById={error?.field === "confirm" ? "reset-form-error" : undefined}
            type={showPassword ? "text" : "password"}
            value={confirmPassword}
            onChange={(e) => { setConfirmPassword(e.target.value); setError(null); }}
            placeholder={t("signUpConfirmPasswordPlaceholder")}
            autoComplete="new-password"
          />

          <button type="submit" disabled={submitting} className={styles.submitBtn}>
            {submitting ? <Loader2 size={18} className={styles.spinner} /> : null}
            {submitting ? t("resetPasswordResetting") : t("resetPasswordSubmit")}
          </button>
        </form>

        <Link href="/login" className={styles.backLink}>
          <ArrowLeft size={16} /> {t("signUpSignIn")}
        </Link>
      </motion.div>
    </div>
  );
}
