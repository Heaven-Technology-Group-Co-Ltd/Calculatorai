"use client";

import React, { useState, useCallback } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import {
  BookOpen,
  Check,
  Sparkles,
  Loader2,
  Shield,
  Zap,
  ArrowLeft,
  AlertCircle,
} from "lucide-react";
import { PageLanguageNotice } from "@/components/features/language/PageLanguageNotice";
import { useLanguage } from "@/lib/LanguageContext";
import { authClient } from "@/lib/auth-client";
import { canPurchasePlan, getCheckoutPlan, isCheckoutPlanId, type CheckoutPlanId } from "@/lib/plans";
import { formulas } from "@/lib/formulas/registry";
import { apiPost, ClientApiError } from "@/lib/api-client";
import styles from "./Purchase.module.css";

const plans = [
  {
    id: "monthly",
    name: { en: "Monthly Pro", th: "รายเดือนโปร" },
    description: { en: "Full access to all calculators and formulas", th: "เข้าถึงเครื่องคิดเลขและสูตรทั้งหมด" },
    features: [
      { en: `${formulas.length}+ formulas & calculators`, th: `${formulas.length}+ สูตรและเครื่องคิดเลข` },
      { en: "Step-by-step solutions", th: "แสดงวิธีทำทีละขั้นตอน" },
      { en: "Multi-language support", th: "รองรับหลายภาษา" },
      { en: "Calculation history", th: "ประวัติการคำนวณ" },
    ],
    highlighted: false,
    icon: BookOpen,
  },
  {
    id: "yearly",
    name: { en: "Yearly Premium", th: "รายปีพรีเมียม" },
    description: { en: "Everything in Pro + priority features", th: "ทุกอย่างในโปร + ฟีเจอร์เพิ่มเติม" },
    features: [
      { en: "Everything in Monthly Pro", th: "ทุกอย่างในรายเดือนโปร" },
      { en: "Advanced engineering tools", th: "เครื่องมือวิศวกรรมขั้นสูง" },
      { en: "Priority support", th: "การสนับสนุนแบบเร่งด่วน" },
      { en: "Save 33% vs monthly", th: "ประหยัด 33% เทียบรายเดือน" },
    ],
    highlighted: true,
    icon: Zap,
  },
  {
    id: "lifetime",
    name: { en: "Lifetime Access", th: "ตลอดชีพ" },
    description: { en: "One-time payment, lifetime access", th: "จ่ายครั้งเดียวใช้ได้ตลอดชีพ" },
    features: [
      { en: "Everything in Yearly Premium", th: "ทุกอย่างในรายปีพรีเมียม" },
      { en: "All future updates", th: "อัปเดตทั้งหมดในอนาคต" },
      { en: "Export & sharing", th: "ส่งออกและแชร์" },
      { en: "Commercial license", th: "ใบอนุญาตเชิงพาณิชย์" },
    ],
    highlighted: false,
    icon: Shield,
  },
] as const;

export function PurchaseClient({ initialSelectedPlan = "yearly", recurringBilling = false }: { initialSelectedPlan?: string; recurringBilling?: boolean } = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isCanceled = searchParams.get("canceled") === "true";
  const { language } = useLanguage();
  const lang = language === "th" ? "th" : "en";
  const priceFormatter = new Intl.NumberFormat(lang === "th" ? "th-TH" : "en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const { data: session, isPending } = authClient.useSession();
  const requiresSignIn = recurringBilling && !session?.user;
  const [portalLoading, setPortalLoading] = useState(false);
  const currentPlan = session?.user?.plan ?? "free";
  const isPurchasable = (planId: string) => isCheckoutPlanId(planId) && canPurchasePlan(currentPlan, planId);
  const currentPlanLabel = plans.find((p) => p.id === currentPlan)?.name[lang] ?? null;
  const requestedPlan = searchParams.get("plan");
  const [selectedPlan, setSelectedPlan] = useState<string>(() =>
    isCheckoutPlanId(requestedPlan) ? requestedPlan : initialSelectedPlan,
  );
  // The session resolves after mount, so a stored selection can be locked by
  // then; derive the effective one instead of syncing it back into state.
  const effectiveSelectedPlan = isPurchasable(selectedPlan)
    ? selectedPlan
    : (plans.find((p) => p.highlighted && isPurchasable(p.id))?.id ??
      plans.find((p) => isPurchasable(p.id))?.id ??
      "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ kind: "checkout" | "billing"; detail?: string } | null>(null);

  const handlePurchase = useCallback(async (planId: CheckoutPlanId) => {
    if (isPending || !canPurchasePlan(currentPlan, planId)) return;
    if (requiresSignIn) {
      router.push(`/login?purchasePlan=${planId}`);
      return;
    }
    setSelectedPlan(planId);
    setLoading(true);
    setError(null);

    try {
      const origin = window.location.origin;

      const checkout = await apiPost<{ url?: string }>("/api/payments/create-checkout-session", {
        planId, successUrl: `${origin}/purchase/success?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${origin}/purchase?canceled=true`,
      });
      if (!checkout.url) throw new Error("No checkout URL returned");
      window.location.href = checkout.url;
    } catch (err) {
      setError({ kind: "checkout", detail: err instanceof ClientApiError ? err.message : undefined });

      setLoading(false);
    }
  }, [currentPlan, isPending, requiresSignIn, router]);

  const manageBilling = async () => {
    setError(null);
    setPortalLoading(true);
    try {
      const portal = await apiPost<{ url: string }>("/api/payments/create-checkout-session", { action: "manage-billing" });
      window.location.assign(portal.url);
    } catch {
      setPortalLoading(false);
      setError({ kind: "billing" });
    }
  };

  return (
    <div className={styles.container} lang={lang}>
      <PageLanguageNotice language={language} />
      {/* ── Back Button ── */}
      <Link href="/" className={styles.backBtn}>
        <ArrowLeft size={14} aria-hidden="true" />
        {lang === "th" ? "กลับหน้าเครื่องคิดเลข" : "Back to calculator"}
      </Link>

      {/* ── Canceled Banner ── */}
      {isCanceled && (
        <div className={styles.canceledBanner} role="status">
          <AlertCircle size={18} className={styles.canceledIcon} />
          <span>
            {lang === "th"
              ? "การชำระเงินถูกยกเลิก คุณสามารถเลือกแพ็กเกจและลองใหม่อีกครั้งได้ตลอดเวลา"
              : "Payment was canceled. You can select a plan and try again anytime."}
          </span>
        </div>
      )}

      <div className={styles.header}>
        <h1>{lang === "th" ? "อัปเกรดเป็นพรีเมียม" : "Upgrade to Premium"}</h1>
        <p>{lang === "th" ? "ปลดล็อกขีดจำกัดเครื่องคิดเลขคณิตศาสตร์พรีเมียม" : "Unlock the full power of Premium Math Calculator"}</p>
      </div>

      {recurringBilling && (
        <div className={styles.header}>
          <p>{lang === "th"
            ? "แพ็กเกจรายเดือนและรายปีต่ออายุอัตโนมัติ ยกเลิกการต่ออายุได้ และใช้สิทธิ์ต่อถึงสิ้นรอบที่จ่ายแล้ว"
            : "Monthly and yearly plans renew automatically. Cancel renewal anytime and keep access until the end of the paid period."}</p>
          {session?.user?.billingManaged && (
            <button type="button" className={styles.backBtn} onClick={manageBilling} disabled={portalLoading}>
              {lang === "th" ? "จัดการแพ็กเกจ / ยกเลิกต่ออายุ" : "Manage billing / cancel renewal"}
            </button>
          )}
        </div>
      )}

      {/* ── Plans Grid ── */}
      <fieldset className={styles.planPicker}>
        <legend>{lang === "th" ? "เลือกแพ็กเกจ" : "Choose a plan"}</legend>
        <div className={styles.planGrid}>
        {plans.map(pkg => {
          const Icon = pkg.icon;
          const isCurrent = pkg.id === currentPlan;
          const purchasable = isPurchasable(pkg.id);
          const locked = isCurrent || !purchasable;
          const isActive = !locked && effectiveSelectedPlan === pkg.id;
          const planName = pkg.name[lang];
          const planDesc = pkg.description[lang];
          const billing = getCheckoutPlan(pkg.id);
          const renews = recurringBilling && billing.interval !== "lifetime";
          const monthly = billing.interval === "month";
          const planPeriod = renews
            ? (lang === "th" ? (monthly ? " / เดือน" : " / ปี") : (monthly ? " / month" : " / year"))
            : (lang === "th" ? " จ่ายครั้งเดียว" : " one-time");

          return (
            <div
              key={pkg.id}
              className={`${styles.planCard} ${pkg.highlighted ? styles.active : ""} ${loading || locked ? styles.planCardDisabled : ""} ${isActive ? styles.planCardActive : ""}`}
              style={{
                transform: isActive ? "scale(0.97)" : "scale(1)",
              }}
            >
              <input
                type="radio"
                id={`purchase-plan-${pkg.id}`}
                name="purchase-plan"
                value={pkg.id}
                className={styles.planRadio}
                checked={isActive}
                disabled={locked || loading}
                onChange={() => setSelectedPlan(pkg.id)}
                aria-label={planName}
                aria-describedby={`purchase-price-${pkg.id} purchase-access-${pkg.id}`}
              />
              {/* ── Current Plan Badge ── */}
              {isCurrent && (
                <span className={styles.currentPlanBadge}>
                  <Check size={14} />
                  {lang === "th" ? "แพ็กเกจปัจจุบัน" : "Current Plan"}
                </span>
              )}
              {/* ── Highlight Background ── */}
              {pkg.highlighted && (
                <div
                  className={styles.highlightBg}
                />
              )}

              {/* ── Best Value Badge ── */}
              {pkg.highlighted && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className={styles.bestValueBadge}
                >
                  <Sparkles size={16} aria-hidden="true" focusable="false" />
                  {lang === "th" ? "คุ้มค่าที่สุด" : "Best Value"}
                </motion.div>
              )}

              {/* ── Loading Indicator ── */}
              {isActive && loading && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className={styles.planLoadingIndicator}
                >
                  <Loader2 size={16} className={`${styles.planLoadingIcon} spin-animation`} aria-hidden="true" focusable="false" />
                </motion.div>
              )}

              {/* ── Plan Header ── */}
              <div className={styles.planHeader}>
                <div className={styles.planHeaderMain}>
                  <div className={styles.planIconBox}>
                    <Icon size={20} color="var(--primary)" />
                  </div>
                  <span className={styles.planNameText}>
                    {planName}
                  </span>
                </div>
              </div>

              {/* ── Price ── */}
              <div className={styles.planPrice} id={`purchase-price-${pkg.id}`}>
                {priceFormatter.format(billing.amountCents / 100)}
                <small>{planPeriod}</small>
              </div>

              {/* ── Description ── */}
              <div className={styles.planDesc} id={`purchase-access-${pkg.id}`}>
                {planDesc}
              </div>

              {/* ── Features ── */}
              <ul className={styles.planFeatures}>
                {pkg.features.map((f, i) => {
                  const featureText = f[lang];
                  return (
                    <li key={i}><Check size={16} />{featureText}</li>
                  );
                })}
              </ul>

              {/* ── Select Card CTA (F-21) ── */}
              <label
                htmlFor={`purchase-plan-${pkg.id}`}
                className={`${styles.selectCardBtn} ${isActive ? styles.selectedCardBtn : ""}`}
              >
                {isCurrent ? (
                  <>
                    <Check size={16} />
                    {lang === "th" ? "แพ็กเกจปัจจุบันของคุณ" : "Your current plan"}
                  </>
                ) : isActive ? (
                  <>
                    <Check size={16} />
                    {lang === "th" ? "เลือกแพ็กเกจนี้แล้ว" : "Selected"}
                  </>
                ) : locked ? (
                  lang === "th" ? "มีแพ็กเกจสูงกว่าอยู่แล้ว" : "Included in your plan"
                ) : (
                  lang === "th" ? `เลือก ${planName}` : `Select ${planName}`
                )}
              </label>
            </div>
          );
        })}
        </div>
      </fieldset>

      {/* ── Single Checkout CTA (F-21) ── */}
      {(() => {
        const activePlan = plans.find((p) => p.id === effectiveSelectedPlan);
        const aName = activePlan ? activePlan.name[lang] : "";
        const billing = activePlan ? getCheckoutPlan(activePlan.id) : null;
        const aPrice = billing ? priceFormatter.format(billing.amountCents / 100) : "";
        const renews = recurringBilling && billing?.interval !== "lifetime";
        const monthly = billing?.interval === "month";
        const noUpgrade = !activePlan;
        return (
          <div className={styles.checkoutActionWrap}>
            {currentPlanLabel && (
              <p className={styles.currentPlanBanner} role="status">
                {lang === "th" ? "แพ็กเกจปัจจุบันของคุณ: " : "Current Plan: "}
                <strong>{currentPlanLabel}</strong>
              </p>
            )}
            {activePlan && billing && (
              <section className={styles.checkoutSummary} aria-labelledby="purchase-summary-title">
                <h2 id="purchase-summary-title">{lang === "th" ? "สรุปก่อนชำระเงิน" : "Before you pay"}</h2>
                <dl>
                  <dt>{lang === "th" ? "ยอดชำระวันนี้" : "Due today"}</dt>
                  <dd>{aName} · {aPrice} USD</dd>
                  <dt>{lang === "th" ? "รอบถัดไป" : "Next charge"}</dt>
                  <dd>{renews
                    ? (lang === "th"
                      ? `${aPrice} USD ทุก${monthly ? "เดือน" : "ปี"} หากไม่ยกเลิกการต่ออายุ`
                      : `${aPrice} USD every ${monthly ? "month" : "year"} unless you cancel renewal`)
                    : (lang === "th" ? "ไม่มีการเรียกเก็บอัตโนมัติ" : "No automatic charges")}</dd>
                  <dt>{lang === "th" ? "ระยะเวลาที่ใช้สิทธิ์" : "Access period"}</dt>
                  <dd>{renews
                    ? (lang === "th" ? "ใช้สิทธิ์ถึงสิ้นรอบที่จ่ายแล้ว" : "Access continues through the paid billing period")
                    : billing.durationDays === null
                      ? (lang === "th" ? "ไม่มีกำหนดหมดอายุ" : "No expiry")
                      : (lang === "th" ? `${billing.durationDays} วัน` : `${billing.durationDays} days`)}</dd>
                  {renews && <>
                    <dt>{lang === "th" ? "วิธียกเลิกการต่ออายุ" : "How to cancel renewal"}</dt>
                    <dd>{lang === "th"
                      ? "หลังสมัคร ให้ลงชื่อเข้าใช้แล้วเลือก “จัดการแพ็กเกจ / ยกเลิกต่ออายุ” ในหน้านี้"
                      : "After subscribing, sign in and choose “Manage billing / cancel renewal” on this page."}</dd>
                  </>}
                </dl>
              </section>
            )}
            <button
              type="button"
              className={styles.checkoutSubmitBtn}
              disabled={loading || noUpgrade || isPending}
              onClick={() => { if (activePlan) void handlePurchase(activePlan.id); }}
            >
              {loading ? (
                <span className={styles.checkoutPending}>
                  <Loader2 size={18} className="spin-animation" />
                  {lang === "th" ? "กำลังนำทางไปหน้าชำระเงิน..." : "Redirecting to checkout..."}
                </span>
              ) : noUpgrade ? (
                <>
                  <Check size={18} />
                  {lang === "th" ? `คุณมีแพ็กเกจ ${currentPlanLabel ?? ""} อยู่แล้ว` : "You already have the highest plan"}
                </>
              ) : (
                <>
                  <Sparkles size={18} />
                  {requiresSignIn
                    ? (lang === "th" ? "ลงชื่อเข้าใช้เพื่อไปต่อ" : "Sign in to continue")
                    : (lang === "th"
                      ? `ดำเนินการชำระเงิน (${aName} • ${aPrice})`
                      : `Proceed to Checkout (${aName} • ${aPrice})`)}
                </>
              )}
            </button>
            <p className={styles.checkoutNote}>
              <Shield size={14} />
              {lang === "th"
                ? "ชำระเงินอย่างปลอดภัยด้วย Stripe • เข้ารหัส 256-bit"
                : "Secure checkout powered by Stripe • 256-bit encryption"}
            </p>
          </div>
        );
      })()}

      {/* ── Error ── */}
      {error && (
        <div className={styles.error} role="alert">
          {error.kind === "billing"
            ? (lang === "th" ? "เปิดหน้าจัดการแพ็กเกจไม่ได้ โปรดลองอีกครั้ง" : "Could not open billing. Please try again.")
            : (lang === "th" ? "เปิดหน้าชำระเงินไม่ได้ โปรดลองอีกครั้ง" : "Could not open checkout. Please try again.")}
          {error.detail && <span lang="en"> {error.detail}</span>}
        </div>
      )}

      {/* ── Loading Overlay ── */}
      {loading && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className={styles.loadingOverlay}
        >
          <motion.div
            animate={{ scale: [1, 1.05, 1] }}
            transition={{ duration: 1.5, repeat: Infinity }}
            className={styles.loadingIconBox}
          >
            <Loader2 size={32} color="var(--primary)" className="spin-animation" />
          </motion.div>
          <span className={styles.loadingTitle}>
            {lang === "th" ? "กำลังนำทางไปยังหน้าชำระเงินที่ปลอดภัย..." : "Redirecting to secure checkout..."}
          </span>
          <span className={styles.loadingSub}>
            {lang === "th" ? "ดำเนินการโดย Stripe" : "Powered by Stripe"}
          </span>
        </motion.div>
      )}
    </div>
  );
}
