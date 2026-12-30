"use client";

import React, { useState, useEffect, useRef } from "react";
import { authClient } from "@/lib/auth-client";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { UserPlus, Mail, Lock, User, CheckCircle, Loader2, ArrowLeft, Eye, EyeOff } from "lucide-react";
import { uiTranslations } from "@/lib/translations";
import { AccountLanguageDropdown } from "@/components/features/language/LanguageDropdown";
import { accountText, type AccountCopyKey } from "@/lib/account-copy";
import { useLanguage } from "@/lib/LanguageContext";
import { apiPost, ClientApiError } from "@/lib/api-client";
import { PASSWORD_POLICY, isValidEmailAddress, isWithinPasswordByteLimit } from "@/lib/validation/vocabulary";
import styles from "./SignUp.module.css";
import { FormField } from "@/components/ui/FormField";

/* ─── animation presets ─── */
const fadeSlideUp = {
  hidden: { opacity: 0, y: 20 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { delay: i * 0.08, duration: 0.4, ease: "easeOut" as const },
  }),
};

const scaleIn = {
  hidden: { opacity: 0, scale: 0.9 },
  visible: { opacity: 1, scale: 1, transition: { duration: 0.35, ease: "easeOut" as const } },
};

type SignUpField = "name" | "email" | "password" | "confirm";

export function signupFieldInvalid(field: SignUpField, invalidField: SignUpField | null): boolean {
  return invalidField === field;
}

export function signupFieldForServerCode(code: string | undefined): SignUpField | null {
  if (!code) return null;
  const normalizedCode = code.toUpperCase();
  if (normalizedCode.includes("EMAIL")) return "email";
  if (normalizedCode.includes("PASSWORD")) return "password";
  if (normalizedCode.includes("NAME")) return "name";
  return null;
}

export function SignUpClient() {
  const { data: session } = authClient.useSession();
  const router = useRouter();
  const { language: lang } = useLanguage();

  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleError, setGoogleError] = useState(false);
  const [invalidField, setInvalidField] = useState<SignUpField | null>(null);
  const [message, setMessage] = useState<{ type: "success" } | { type: "error"; key: AccountCopyKey | "signUpPasswordMismatch"; detail?: string } | null>(null);

  /* ─── redirect if already logged in ─── */
  useEffect(() => {
    if (session) router.replace("/");
  }, [session, router]);

  useEffect(() => {
    if (invalidField && message?.type === "error" && !loading) {
      formRef.current?.querySelector<HTMLInputElement>(`#signup-${invalidField}`)?.focus();
    }
  }, [invalidField, message, loading]);

  const clearFieldError = (field: SignUpField) => {
    if (invalidField === field) {
      setInvalidField(null);
      setMessage(null);
    }
  };

  /* ─── t helper ─── */
  const t = (key: keyof typeof uiTranslations) => uiTranslations[key][lang];
  const nameInvalid = signupFieldInvalid("name", invalidField);
  const emailInvalid = signupFieldInvalid("email", invalidField);
  const passwordInvalid = signupFieldInvalid("password", invalidField);
  const confirmationInvalid = signupFieldInvalid("confirm", invalidField);

  /* ─── submit handler ─── */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setInvalidField(null);

    if (!name.trim() || !email.trim() || !password.trim()) {
      setInvalidField(!name.trim() ? "name" : !email.trim() ? "email" : "password");
      setMessage({ type: "error", key: "required" });
      return;
    }
    if (!isValidEmailAddress(email.trim())) {
      setInvalidField("email");
      setMessage({ type: "error", key: "emailInvalid" });
      return;
    }
    if (password.length < PASSWORD_POLICY.minChars) {
      setInvalidField("password");
      setMessage({ type: "error", key: "passwordMin" });
      return;
    }
    if (!isWithinPasswordByteLimit(password)) {
      setInvalidField("password");
      setMessage({ type: "error", key: "passwordMax" });
      return;
    }
    if (!confirmPassword.trim() || password !== confirmPassword) {
      setInvalidField("confirm");
      setMessage({ type: "error", key: "signUpPasswordMismatch" });
      return;
    }

    setLoading(true);
    try {
      await apiPost("/api/auth/register", { name: name.trim(), email: email.trim(), password });

      setMessage({ type: "success" });
    } catch (err) {
      const detail = err instanceof ClientApiError ? err.message : undefined;
      if (err instanceof ClientApiError) setInvalidField(signupFieldForServerCode(err.code));
      setMessage({ type: "error", key: err instanceof ClientApiError ? "requestFailed" : "network", detail });
    } finally {
      setLoading(false);
    }
  };

  const successHeadingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (message?.type === "success") successHeadingRef.current?.focus();
  }, [message]);
  const handleGoogleSignUp = async () => {
    if (googleLoading || loading) return;
    setGoogleLoading(true);
    setGoogleError(false);
    try {
      await authClient.signIn.social({ provider: "google", callbackURL: "/" });
    } catch {
      setGoogleError(true);
      setGoogleLoading(false);
    }
  };
  /* ─── Loading spinner ─── */
  if (session === undefined) {
    return (
      <div className={styles.shell}>
        <div className={styles.loadingWrap}>
          <Loader2 size={28} className="spin-animation" color="var(--primary)" />
          <span>{t("loading")}</span>
        </div>
      </div>
    );
  }

  /* ─── Success state ─── */
  if (message?.type === "success") {
    return (
      <div className={styles.shell}>
        <motion.div
          className={styles.card}
          variants={scaleIn}
          initial="hidden"
          animate="visible"
        >
          <AccountLanguageDropdown />
          <div className={styles.successOverlay}>
            <motion.div
              className={styles.successIcon}
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", stiffness: 200, damping: 15, delay: 0.1 }}
            >
              <CheckCircle size={36} color="var(--success)" />
            </motion.div>
            <motion.h1
              ref={successHeadingRef}
              tabIndex={-1}
              role="status"
              className={styles.successTitle}
              variants={fadeSlideUp}
              custom={0}
              initial="hidden"
              animate="visible"
            >
              {t("signUpSuccessTitle")}
            </motion.h1>
            <motion.p
              className={styles.successDesc}
              variants={fadeSlideUp}
              custom={1}
              initial="hidden"
              animate="visible"
            >
              {t("signUpSuccessDesc")}
            </motion.p>
            <motion.button
              className={`${styles.submitBtn} ${styles.successButton}`}
              onClick={() => router.push("/")}
              variants={fadeSlideUp}
              custom={2}
              initial="hidden"
              animate="visible"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
            >
              <ArrowLeft size={16} />
              {t("verifyGoHome")}
            </motion.button>
          </div>
        </motion.div>
      </div>
    );
  }

  /* ─── Main form ─── */
  return (
    <div className={styles.shell}>
      <motion.div
        className={styles.card}
        variants={scaleIn}
        initial="hidden"
        animate="visible"
      >
        <AccountLanguageDropdown />
        {/* ── Header ── */}
        <motion.div className={styles.header} variants={fadeSlideUp} custom={0} initial="hidden" animate="visible">
          <div className={styles.iconCircle}>
            <UserPlus size={24} color="var(--primary)" />
          </div>
          <h1 className={styles.title}>{t("signUpTitle")}</h1>
          <p className={styles.subtitle}>{t("signUpSubtitle")}</p>
        </motion.div>

        {/* ── Form ── */}
        <form ref={formRef} className={styles.form} onSubmit={handleSubmit} noValidate>
          {/* Name field */}
          <motion.div className={styles.inputGroup} variants={fadeSlideUp} custom={1} initial="hidden" animate="visible">
            <FormField
              id="signup-name"
              required
              label={<><User size={16} aria-hidden="true" focusable="false" />{t("signUpNameLabel")}</>}
              labelClassName={styles.inputLabel}
              className={styles.inputField}
              invalid={nameInvalid}
              describedById={nameInvalid ? "signup-form-error" : undefined}
              type="text"
              placeholder={t("signUpNamePlaceholder")}
              value={name}
              onChange={(e) => { setName(e.target.value); clearFieldError("name"); }}
              autoComplete="name"
              disabled={loading}
            />
          </motion.div>

          {/* Email field */}
          <motion.div className={styles.inputGroup} variants={fadeSlideUp} custom={2} initial="hidden" animate="visible">
            <FormField
              id="signup-email"
              required
              label={<><Mail size={16} aria-hidden="true" focusable="false" />{t("signUpEmailLabel")}</>}
              labelClassName={styles.inputLabel}
              className={styles.inputField}
              invalid={emailInvalid}
              describedById={emailInvalid ? "signup-form-error" : undefined}
              type="email"
              placeholder={t("signUpEmailPlaceholder")}
              value={email}
              onChange={(e) => { setEmail(e.target.value); clearFieldError("email"); }}
              autoComplete="email"
              disabled={loading}
            />
          </motion.div>

          {/* Password field */}
          <motion.div className={styles.inputGroup} variants={fadeSlideUp} custom={3} initial="hidden" animate="visible">
            <FormField
              id="signup-password"
              required
              label={<><Lock size={16} aria-hidden="true" focusable="false" />{t("signUpPasswordLabel")}</>}
              labelClassName={styles.inputLabel}
              className={styles.inputField}
              invalid={passwordInvalid}
              describedById={passwordInvalid ? "signup-form-error" : undefined}
              type={showPassword ? "text" : "password"}
              hint={accountText(lang, "passwordHint")}
              placeholder={t("signUpPasswordPlaceholder")}
              value={password}
              onChange={(e) => { setPassword(e.target.value); clearFieldError("password"); }}
              autoComplete="new-password"
              minLength={PASSWORD_POLICY.minChars}
              disabled={loading}
              endAdornment={<button
                type="button"
                className={styles.passwordToggle}
                onClick={() => setShowPassword(!showPassword)}
                aria-label={t(showPassword ? "hidePassword" : "showPassword")}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff size={16} aria-hidden="true" focusable="false" /> : <Eye size={16} aria-hidden="true" focusable="false" />}
              </button>}
            />
          </motion.div>

          {/* Confirm Password field */}
          <motion.div className={styles.inputGroup} variants={fadeSlideUp} custom={4} initial="hidden" animate="visible">
            <FormField
              id="signup-confirm"
              required
              label={<><Lock size={16} aria-hidden="true" focusable="false" />{t("signUpConfirmPasswordLabel")}</>}
              labelClassName={styles.inputLabel}
              className={styles.inputField}
              invalid={confirmationInvalid}
              describedById={confirmationInvalid ? "signup-form-error" : undefined}
              type={showPassword ? "text" : "password"}
              hint={accountText(lang, "confirmHint")}
              placeholder={t("signUpConfirmPasswordPlaceholder")}
              value={confirmPassword}
              onChange={(e) => { setConfirmPassword(e.target.value); clearFieldError("confirm"); }}
              autoComplete="new-password"
              minLength={PASSWORD_POLICY.minChars}
              disabled={loading}
            />
          </motion.div>

          {/* Error message */}
          <AnimatePresence>
            {message?.type === "error" && (
              <motion.div
                id="signup-form-error"
                role="alert"
                className={`${styles.messageBox} ${styles.messageError}`}
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2 }}
              >
                {message.key === "signUpPasswordMismatch" ? t(message.key) : accountText(lang, message.key)}
                {message.detail && <span lang="en"> {message.detail}</span>}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Submit button */}
          <motion.button
            className={styles.submitBtn}
            type="submit"
            disabled={loading}
            variants={fadeSlideUp}
            custom={5}
            initial="hidden"
            animate="visible"
            whileHover={{ scale: loading ? 1 : 1.02 }}
            whileTap={{ scale: loading ? 1 : 0.98 }}
          >
            {loading ? (
              <>
                <Loader2 size={18} className="spin-animation" />
                {t("signUpBtnLoading")}
              </>
            ) : (
              t("signUpBtn")
            )}
          </motion.button>
        </form>

        {/* Divider */}
        <motion.div className={styles.divider} variants={fadeSlideUp} custom={6} initial="hidden" animate="visible">
          <span className={styles.dividerText}>
            {lang === "th" ? "หรือ" : lang === "jp" ? "または" : lang === "ch" ? "或" : lang === "ko" ? "또는" : "OR"}
          </span>
        </motion.div>

        {/* Google sign-in */}
        <motion.button
          className={styles.googleBtn}
          type="button"
          onClick={() => void handleGoogleSignUp()}
          disabled={googleLoading || loading}
          variants={fadeSlideUp}
          custom={7}
          initial="hidden"
          animate="visible"
          whileHover={{ scale: 1.01 }}
          whileTap={{ scale: 0.98 }}
        >
          <svg className={styles.googleIcon} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09a6.6 6.6 0 0 1-.35-2.09c0-.73.12-1.44.35-2.09V7.12H2.18a11 11 0 0 0 0 9.76l3.66-2.79z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A10.9 10.9 0 0 0 12 1a10.98 10.98 0 0 0-9.82 6.12l3.66 2.79A6.6 6.6 0 0 1 12 5.38z"/>
          </svg>
          {googleLoading ? t("loading") : t("signUpGoogle")}
        </motion.button>

        {googleError && <p role="alert" className={styles.googleError}>{accountText(lang, "network")}</p>}
        {/* Footer */}
        <motion.p className={styles.footer} variants={fadeSlideUp} custom={8} initial="hidden" animate="visible">
          {t("signUpHasAccount")}{" "}
          <Link href="/login" className={styles.footerLink}>
            {t("signUpSignIn")}
          </Link>
        </motion.p>
      </motion.div>
    </div>
  );
}
