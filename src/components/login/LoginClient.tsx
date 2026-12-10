"use client";

import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { authClient } from "@/lib/auth-client";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { Mail, Lock, LogIn, Loader2, AlertCircle, ArrowLeft, Eye, EyeOff } from "lucide-react";
import { useLanguage } from "@/lib/LanguageContext";
import { apiPost, ClientApiError } from "@/lib/api-client";
import { isValidEmailAddress } from "@/lib/validation/vocabulary";
import styles from "./Login.module.css";
import { FormField } from "@/components/ui/FormField";

/* ─── animation presets ─── */
const fadeSlideUp = {
  hidden: { opacity: 0, y: 20 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.4, delay: i * 0.1, ease: "easeOut" as const },
  }),
};

export function forgotPasswordError(failure: unknown, language: string): string {
  if (failure instanceof ClientApiError) return failure.message || (language === "th" ? "ไม่สามารถส่งลิงก์รีเซ็ตรหัสผ่านได้" : "Failed to send reset link.");
  return language === "th" ? "เกิดข้อผิดพลาดในการเชื่อมต่อเครือข่าย" : "Network error. Unable to reach server.";
}

export function LoginClient() {
  const router = useRouter();
  const { data: sessionData, isPending } = authClient.useSession();
  useEffect(() => { if (!isPending && sessionData) router.replace("/"); }, [router, isPending, sessionData]);
  const { language: lang, t: tr } = useLanguage();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusModeHeading = useRef(false);
  const [invalidField, setInvalidField] = useState<"email" | "password" | "forgot-email" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotLoading, setForgotLoading] = useState(false);
  const [showResend, setShowResend] = useState(false);
  const [resendState, setResendState] = useState<"idle" | "pending" | "accepted" | "failed">("idle");
  const resendRequest = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const resetResend = () => {
    resendRequest.current?.abort();
    resendRequest.current = null;
    setShowResend(false);
    setResendState("idle");
  };

  useLayoutEffect(() => {
    if (focusModeHeading.current) {
      focusModeHeading.current = false;
      heading.current?.focus();
    }
  }, [mode]);

  const changeMode = (next: "signin" | "forgot") => {
    setError(null);
    setInvalidField(null);
    resetResend();
    setForgotEmail(next === "forgot" ? email : "");
    setForgotSent(false);
    focusModeHeading.current = true;
    setMode(next);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    resetResend();
    setError(null);
    setInvalidField(null);

    const invalid = !isValidEmailAddress(email) ? "email" : !password.trim() ? "password" : null;
    if (invalid) {
      setInvalidField(invalid);
      setError(!email.trim() || invalid === "password" ? tr("loginErrorRequired") :
        lang === "th" ? "กรุณากรอกอีเมลให้ถูกต้อง" : "Enter a valid email address");
      e.currentTarget.querySelector<HTMLInputElement>(`#login-${invalid}`)?.focus();
      return;
    }

    setLoading(true);
    try {
      const { error: signInError } = await authClient.signIn.email({
        email: email.trim(),
        password,
        callbackURL: "/",
      });

      if (signInError) {
        if (signInError.message === "USER_BANNED") {
          setError(
            lang === "th"
              ? "บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อผู้ดูแลระบบ"
              : "This account has been banned. Please contact support."
          );
          setShowResend(false);
        } else if (signInError.message === "EMAIL_UNVERIFIED") {
          setError(
            lang === "th"
              ? "บัญชีนี้ยังไม่ได้ยืนยันอีเมล กรุณาตรวจสอบกล่องจดหมายของคุณ"
              : "Please verify your email address before signing in."
          );
          setShowResend(true);
        } else {
          setError(tr("loginErrorFailed"));
          setShowResend(false);
        }
        setLoading(false);
        return;
      }

      router.push("/");
      router.refresh();
    } catch {
      setError(tr("loginErrorFailed"));
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (!showResend || resendRequest.current || resendState === "accepted") return;
    const request = new AbortController();
    resendRequest.current = request;
    setResendState("pending");
    try {
      await apiPost("/api/auth/register", { email: email.trim(), password: crypto.randomUUID(), name: "" }, { signal: request.signal });
      if (resendRequest.current === request) setResendState("accepted");
    } catch {
      if (resendRequest.current === request) setResendState("failed");
    } finally {
      if (resendRequest.current === request) resendRequest.current = null;
    }
  };

  const handleGoogleSignIn = async () => {
    setGoogleLoading(true);
    await authClient.signIn.social({ provider: "google", callbackURL: "/" });
  };

  const handleForgotSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setInvalidField(null);
    if (!isValidEmailAddress(forgotEmail)) {
      setInvalidField("forgot-email");
      e.currentTarget.querySelector<HTMLInputElement>("#forgot-email")?.focus();
      setError(lang === "th" ? "กรุณากรอกอีเมลให้ถูกต้อง" : "Enter a valid email address");
      return;
    }
    setForgotLoading(true);
    try {
      await apiPost("/api/auth/forgot-password", { email: forgotEmail });
      setForgotSent(true);
    } catch (failure) {
      setError(forgotPasswordError(failure, lang));
    } finally {
      setForgotLoading(false);
    }
  };

  return (
    <div className={styles.shell}>
      <motion.div
        className={styles.card}
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: "easeOut" }}
      >
        {/* ── Calculator Display Strip ── */}
        <div className={styles.display}>
          <motion.div
            className={styles.displayPrompt}
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.7 }}
            transition={{ delay: 0.15, duration: 0.3 }}
          >
            {tr("loginDisplayPrompt")}
          </motion.div>
          <motion.h1
            ref={heading}
            tabIndex={-1}
            className={styles.displayStatus}
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.3, duration: 0.4, ease: "easeOut" }}
          >
            {mode === "signin" ? tr("loginTitle") : tr("loginForgotPassword")}
            <span className={styles.displayCursor} aria-hidden="true" />
          </motion.h1>
        </div>

        {/* ── Form Body ── */}
        <div className={styles.body}>
          <AnimatePresence mode="wait">
            {mode === "signin" ? (
              <motion.div
                key="signin-view"
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 10 }}
                transition={{ duration: 0.25 }}
              >
                <form onSubmit={handleSubmit} noValidate>
                  {/* Error */}
                  {error && (
                    <motion.div
                      id="login-form-error"
                      role="alert"
                      className={`${styles.messageBox} ${styles.messageError}`}
                      variants={fadeSlideUp}
                      custom={0}
                      initial="hidden"
                      animate="visible"
                    >
                      <AlertCircle size={16} aria-hidden="true" focusable="false" />
                      <div className={styles.messageActions}>
                        <span>{error}</span>
                      </div>
                    </motion.div>
                  )}

                  {showResend && (
                    <div className={styles.resendWrap}>
                      <div role="status" className={resendState === "failed" ? styles.resendError : styles.resendStatus}>
                        {resendState === "accepted" && (lang === "th"
                          ? "รับคำขอแล้ว หากอีเมลนี้ต้องยืนยัน โปรดตรวจสอบกล่องจดหมาย"
                          : "Request received. If this address needs verification, check your inbox.")}
                        {resendState === "failed" && (lang === "th"
                          ? "ส่งคำขอไม่สำเร็จ โปรดลองใหม่"
                          : "Could not submit the request. Try again.")}
                      </div>
                      <button
                        type="button"
                        onClick={handleResend}
                        aria-disabled={resendState === "pending" || resendState === "accepted"}
                        className={styles.resendButton}
                      >
                        {resendState === "pending"
                          ? (lang === "th" ? "กำลังส่ง..." : "Sending...")
                          : (lang === "th" ? "ส่งอีเมลยืนยันซ้ำ" : "Resend verification email")}
                      </button>
                    </div>
                  )}

                  {/* Email */}
                  <motion.div
                    className={styles.field}
                    variants={fadeSlideUp}
                    custom={1}
                    initial="hidden"
                    animate="visible"
                  >
                    <FormField
                      id="login-email"
                      label={tr("loginEmailLabel")}
                      labelClassName={styles.label}
                      className={styles.input}
                      invalid={invalidField === "email"}
                      describedById={invalidField === "email" ? "login-form-error" : undefined}
                      required
                      type="email"
                      placeholder="hello@example.com"
                      value={email}
                      onChange={(e) => { setEmail(e.target.value); setError(null); setInvalidField(null); resetResend(); }}
                      autoComplete="email"
                      disabled={loading || googleLoading}
                    />
                  </motion.div>

                  {/* Password */}
                  <motion.div
                    className={styles.field}
                    variants={fadeSlideUp}
                    custom={2}
                    initial="hidden"
                    animate="visible"
                  >
                    <FormField
                      id="login-password"
                      label={tr("loginPasswordLabel")}
                      labelClassName={styles.label}
                      labelAction={<button
                        type="button"
                        className={styles.forgotLink}
                        disabled={loading || googleLoading}
                        onClick={() => changeMode("forgot")}
                      >
                        {tr("loginForgotPassword")}
                      </button>}
                      className={styles.input}
                      invalid={invalidField === "password"}
                      describedById={invalidField === "password" ? "login-form-error" : undefined}
                      required
                      type={showPassword ? "text" : "password"}
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (invalidField === "password") { setError(null); setInvalidField(null); }
                      }}
                      autoComplete="current-password"
                      disabled={loading || googleLoading}
                      endAdornment={<button
                        type="button"
                        className={styles.passwordToggle}
                        aria-label={tr(showPassword ? "hidePassword" : "showPassword")}
                        aria-pressed={showPassword}
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? <EyeOff size={16} aria-hidden="true" focusable="false" /> : <Eye size={16} aria-hidden="true" focusable="false" />}
                      </button>}
                    />
                  </motion.div>

                  {/* Submit */}
                  <motion.div
                    variants={fadeSlideUp}
                    custom={3}
                    initial="hidden"
                    animate="visible"
                  >
                    <button
                      type="submit"
                      className={styles.submitBtn}
                      disabled={loading || googleLoading}
                    >
                      {loading ? (
                        <>
                          <Loader2 size={18} className={styles.spinner} />
                          {tr("loginLoading")}
                        </>
                      ) : (
                        <>
                          <LogIn size={18} />
                          {tr("loginSubmit")}
                        </>
                      )}
                    </button>
                  </motion.div>
                </form>

                {/* Divider */}
                <motion.div
                  className={styles.divider}
                  variants={fadeSlideUp}
                  custom={4}
                  initial="hidden"
                  animate="visible"
                >
                  or
                </motion.div>

                {/* Google */}
                <motion.div
                  variants={fadeSlideUp}
                  custom={5}
                  initial="hidden"
                  animate="visible"
                >
                  <button
                    type="button"
                    className={styles.googleBtn}
                    onClick={handleGoogleSignIn}
                    disabled={loading || googleLoading}
                  >
                    {googleLoading ? (
                      <Loader2 size={18} className={styles.spinner} />
                    ) : (
                      <svg className={styles.googleIcon} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path
                          fill="#4285F4"
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                        />
                      </svg>
                    )}
                    {tr("loginGoogle")}
                  </button>
                </motion.div>

                {/* Footer */}
                <motion.p
                  className={styles.footer}
                  variants={fadeSlideUp}
                  custom={6}
                  initial="hidden"
                  animate="visible"
                >
                  {tr("loginNoAccount")}{" "}
                  <Link href="/signup" className={styles.footerLink}>
                    {tr("loginSignUp")}
                  </Link>
                </motion.p>
              </motion.div>
            ) : (
              <motion.div
                key="forgot-view"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.25 }}
                className={styles.forgotWrap}
              >
                {forgotSent ? (
                  <div className={styles.forgotSentWrap}>
                    <p role="status" className={styles.forgotSent}>
                      {tr("forgotPasswordSent")}
                    </p>
                    <button
                      type="button"
                      className={styles.forgotBack}
                      disabled={forgotLoading}
                      onClick={() => changeMode("signin")}
                    >
                      <ArrowLeft size={14} />
                      {tr("forgotPasswordBack")}
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleForgotSubmit} noValidate className={styles.forgotForm}>
                    {error && (
                    <div id="forgot-form-error" role="alert" className={`${styles.messageBox} ${styles.messageError}`}>
                        <AlertCircle size={14} />
                        {error}
                      </div>
                    )}
                    <p className={styles.forgotDesc}>
                      {tr("forgotPasswordDesc")}
                    </p>
                    <div className={styles.field}>
                      <FormField
                        id="forgot-email"
                        label={tr("loginEmailLabel")}
                        labelClassName={styles.label}
                        className={styles.input}
                        invalid={invalidField === "forgot-email"}
                        describedById={invalidField === "forgot-email" ? "forgot-form-error" : undefined}
                        type="email"
                        value={forgotEmail}
                        onChange={(e) => { setForgotEmail(e.target.value); setError(null); setInvalidField(null); }}
                        placeholder={tr("signUpEmailPlaceholder")}
                        autoComplete="email"
                        disabled={forgotLoading}
                        required
                      />
                    </div>

                    <button
                      type="submit"
                      className={styles.forgotBtn}
                      disabled={forgotLoading}
                    >
                      {forgotLoading ? (
                        <>
                          <Loader2 size={16} className={styles.spinner} />
                          {lang === "th" ? "กำลังส่ง..." : "Sending..."}
                        </>
                      ) : (
                        tr("forgotPasswordSend")
                      )}
                    </button>

                    <button
                      type="button"
                      className={styles.forgotBack}
                      disabled={forgotLoading}
                      onClick={() => changeMode("signin")}
                    >
                      <ArrowLeft size={14} />
                      {tr("forgotPasswordBack")}
                    </button>
                  </form>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </div>
  );
}
