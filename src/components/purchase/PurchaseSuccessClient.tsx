"use client";

import React, { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { CheckCircle, Clock, Loader2, RotateCw, XCircle } from "lucide-react";
import { PageLanguageNotice } from "@/components/features/language/PageLanguageNotice";
import { useLanguage } from "@/lib/LanguageContext";
import { formatPaymentAmount, verifyPayment, type Verification } from "./payment-verification";
import styles from "./PurchaseSuccess.module.css";

const copy = {
  th: {
    checking: ["กำลังตรวจสถานะการชำระ", "กำลังตรวจรายการเดิม ไม่ได้เริ่มการชำระใหม่"],
    pending: ["ยังไม่ยืนยันการชำระ", "ระบบยังไม่ได้รับการยืนยัน หากเพิ่งชำระ ให้รอสักครู่แล้วตรวจรายการเดิมอีกครั้ง"],
    paid: ["ได้รับการชำระเงินแล้ว", "ยืนยันการชำระแล้ว แต่หน้านี้ยังยืนยันไม่ได้ว่าสิทธิ์ Premium เปิดใช้งานแล้ว"],
    expired: ["ลิงก์ชำระเงินหมดอายุ", "รายการนี้ไม่สามารถใช้ชำระต่อได้ หากชำระไปแล้ว ให้ตรวจใบเสร็จก่อนดำเนินการต่อ"],
    missing: ["ไม่พบลิงก์รายการชำระ", "เปิดลิงก์เดิมที่ใช้กลับจากการชำระ หรือดูใบเสร็จจาก Stripe หากได้รับแล้ว"],
    unavailable: ["ไม่พบรายการจากลิงก์นี้", "ตรวจว่าลิงก์เป็นลิงก์เดิมของรายการที่ต้องการเช็ก"],
    account: ["ตรวจรายการนี้ในบัญชีปัจจุบันไม่ได้", "เข้าสู่บัญชีที่ใช้ตอนชำระ แล้วเปิดลิงก์เดิมอีกครั้ง"],
    "no-payment": ["รายการนี้ไม่ต้องชำระเงิน", "หน้านี้ยังยืนยันการเปิดสิทธิ์ Premium ไม่ได้"],
    retryable: ["ยังตรวจสถานะไม่ได้", "ลองตรวจรายการเดิมอีกครั้ง โดยไม่ต้องเปิดรายการใหม่"],
    "rate-limited": ["ตรวจสถานะถี่เกินไป", "รอสักครู่ก่อนกดตรวจสถานะรายการเดิมอีกครั้ง"],
    retry: "ตรวจสถานะรายการเดิมอีกครั้ง",
    preventDuplicate: "หากจ่ายแล้ว อย่าจ่ายซ้ำระหว่างที่ยังตรวจสอบอยู่",
    returnHome: "กลับหน้าเครื่องคำนวณ",
    amount: "ยอดชำระ",
    reference: "เลขอ้างอิงรายการ",
    nextStep: "ไปใช้เครื่องคำนวณต่อ",
  },
  en: {
    checking: ["Checking payment status", "We're checking the original payment, not starting a new one."],
    pending: ["Payment not yet confirmed", "If you just paid, wait a moment and check the same payment again."],
    paid: ["Payment received", "Your payment is confirmed. This page can't yet confirm that Premium access is active."],
    expired: ["Checkout link expired", "This checkout can't take another payment. If you already paid, check your receipt before proceeding."],
    missing: ["Payment link missing", "Open the original payment return link or check your Stripe receipt if you received one."],
    unavailable: ["Payment not found at this link", "Check that you're using the original payment return link."],
    account: ["Payment unavailable in this account", "Sign in to the account you used to pay, then reopen the original link."],
    "no-payment": ["No payment required", "This page can't confirm that Premium access is active."],
    retryable: ["Unable to verify payment yet", "Try checking the same payment again without starting a new one."],
    "rate-limited": ["Too many status checks", "Wait a moment before checking the same payment again."],
    retry: "Check the same payment again",
    preventDuplicate: "If you've already paid, don't pay again while checking.",
    returnHome: "Back to calculator",
    amount: "Amount paid",
    reference: "Payment reference",
    nextStep: "Continue to calculator",
  },
} as const;

export function PurchaseSuccessClient() {
  const sessionId = useSearchParams().get("session_id");
  return <PaymentReturn key={sessionId ?? ""} sessionId={sessionId} />;
}

function PaymentReturn({ sessionId }: { sessionId: string | null }) {
  const { language } = useLanguage();
  const lang = language === "th" ? "th" : "en";
  const labels = copy[lang];
  const reduceMotion = useReducedMotion();
  const statusHeading = useRef<HTMLHeadingElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [verification, setVerification] = useState<Verification>({ kind: sessionId ? "checking" : "missing" });

  useEffect(() => {
    if (!sessionId) return;
    const controller = new AbortController();
    void verifyPayment(sessionId, controller.signal).then((result) => {
      if (result && !controller.signal.aborted) setVerification(result);
    });
    return () => controller.abort();
  }, [attempt, sessionId]);

  function recheck() {
    // Retry unmounts the button. Move focus to the stable result before that
    // happens; a later response must not steal focus after the user moves on.
    statusHeading.current?.focus();
    setVerification({ kind: "checking" });
    setAttempt((value) => value + 1);
  }

  const { kind } = verification;
  const checking = kind === "checking";
  const paid = kind === "paid";
  const [title, description] = labels[kind];
  const canRetry = Boolean(sessionId) && (kind === "pending" || kind === "retryable" || kind === "rate-limited");
  const amount = paid ? formatPaymentAmount(verification.payment, lang) : null;
  const reference = paid && sessionId ? sessionId : null;
  const icon = checking ? <Loader2 size={40} className={reduceMotion ? undefined : "spin-animation"} /> :
    paid ? <CheckCircle size={48} color="var(--success)" /> :
    canRetry || kind === "no-payment" ? <Clock size={44} color="var(--primary)" /> :
    <XCircle size={44} color="var(--error)" />;
  const iconClass = paid ? `${styles.iconBoxCircle} ${styles.iconBoxSuccess}` :
    !checking && !canRetry && kind !== "no-payment" ? `${styles.iconBoxCircle} ${styles.iconBoxError}` : styles.iconBox;

  return (
    <div className={styles.container} lang={lang}>
      <PageLanguageNotice language={language} />
      <motion.div initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} className={styles.stateWrap}>
        <div className={iconClass} aria-hidden="true">{icon}</div>
        <div role="status" aria-live="polite">
          <h1 ref={statusHeading} tabIndex={-1} className={checking ? styles.titleSmall : styles.title}>{title}</h1>
          <p className={styles.desc}>{description}</p>
        </div>
        {amount && (
          <div className={styles.paymentCard}>
            <div className={styles.paymentLabel}>{labels.amount}</div>
            <div className={styles.paymentAmount}>{amount}</div>
            {reference && <div className={styles.paymentLabel}>{labels.reference}: <code>{reference}</code></div>}
          </div>
        )}
        {!checking && !paid && kind !== "no-payment" && <p className={styles.desc}>{labels.preventDuplicate}</p>}
        <div className={styles.btnRow}>
          {canRetry && (
            <button type="button" className={styles.btnSecondary} onClick={recheck}>
              <RotateCw size={16} aria-hidden="true" />{labels.retry}
            </button>
          )}
          {paid ? (
            <Link href="/" prefetch={false} className={styles.btnSecondary}>{labels.nextStep}</Link>
          ) : (
            <Link href="/" prefetch={false} className={styles.homeLink}>{labels.returnHome}</Link>
          )}
        </div>
      </motion.div>
    </div>
  );
}
