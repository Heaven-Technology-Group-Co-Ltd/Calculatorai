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
import { MAX_HISTORY } from "@/lib/calculator-history-store";
import { apiPost, ClientApiError } from "@/lib/api-client";
import styles from "./Purchase.module.css";

const plans = [
  {
    id: "monthly",
    name: { en: "Monthly Pro", th: "รายเดือนโปร" },
    highlighted: false,
    icon: BookOpen,
  },
  {
    id: "yearly",
    name: { en: "Yearly Premium", th: "รายปีพรีเมียม" },
    highlighted: true,
    icon: Zap,
  },
  {
    id: "lifetime",
    name: { en: "Lifetime Access", th: "ตลอดชีพ" },
    highlighted: false,
    icon: Shield,
  },
] as const;

export function PurchaseClient({ initialSelectedPlan = "yearly", recurringBilling = false, checkoutEnabled = false }: {
  initialSelectedPlan?: string;
  recurringBilling?: boolean;
  checkoutEnabled?: boolean;
} = {}) {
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
  const monthlyAnnualCents = getCheckoutPlan("monthly").amountCents * 12;
  const yearlySavings = Math.floor(100 * (monthlyAnnualCents - getCheckoutPlan("yearly").amountCents) / monthlyAnnualCents);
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
    if (!checkoutEnabled || isPending || !canPurchasePlan(currentPlan, planId)) return;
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
  }, [checkoutEnabled, currentPlan, isPending, requiresSignIn, router]);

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
      {checkoutEnabled && isCanceled && (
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
        <h1>{lang === "th" ? "แพ็กเกจ Calculatorai" : "Calculatorai plans"}</h1>
        <p>{lang === "th"
          ? "ใช้คลังสูตรได้โดยไม่ต้องซื้อแพ็กเกจ เปรียบเทียบราคาและระยะเวลาใช้งานได้ด้านล่าง"
          : "You do not need a paid plan to use the formula catalog. Compare paid plans by price and access period below."}</p>
        <p>{lang === "th"
          ? `บัญชีที่ลงชื่อเข้าใช้ดูประวัติล่าสุดได้ไม่เกิน ${MAX_HISTORY} รายการ ไม่ต้องซื้อแพ็กเกจ`
          : `Signed-in accounts can view up to ${MAX_HISTORY} recent calculations without buying a plan.`}</p>
      </div>

      {!checkoutEnabled && (
        <div className={styles.canceledBanner} role="status">
          <span>
            <strong>{lang === "th" ? "เร็ว ๆ นี้" : "Coming soon"}</strong>
            {" · "}
            {lang === "th" ? "ยังไม่เปิดรับชำระเงิน" : "Payments are not available yet."}
          </span>
        </div>
      )}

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
        <legend>{checkoutEnabled
          ? (lang === "th" ? "เลือกแพ็กเกจ" : "Choose a plan")
          : (lang === "th" ? "เปรียบเทียบแพ็กเกจ" : "Compare plans")
        }</legend>
        <div className={styles.planGrid}>
        {plans.map(pkg => {
          const Icon = pkg.icon;
          const isCurrent = pkg.id === currentPlan;
          const purchasable = isPurchasable(pkg.id);
          const locked = isCurrent || !purchasable;
          const isActive = checkoutEnabled && !locked && effectiveSelectedPlan === pkg.id;
          const planName = pkg.name[lang];
          const billing = getCheckoutPlan(pkg.id);
          const renews = recurringBilling && billing.interval !== "lifetime";
          const monthly = billing.interval === "month";
          const planPeriod = renews
            ? (lang === "th" ? (monthly ? " / เดือน" : " / ปี") : (monthly ? " / month" : " / year"))
            : (lang === "th" ? " จ่ายครั้งเดียว" : " one-time");
          const accessTerm = billing.durationDays === null
            ? (lang === "th" ? "ไม่มีกำหนดหมดอายุ" : "No expiry")
            : renews
              ? (lang === "th" ? "ต่ออายุอัตโนมัติ ยกเลิกได้" : "Renews automatically; cancel renewal anytime")
              : (lang === "th" ? `ระยะเวลา ${billing.durationDays} วัน` : `${billing.durationDays} days of access`);

          return (
            <div
              key={pkg.id}
              className={`${styles.planCard} ${pkg.highlighted ? styles.active : ""} ${loading || locked || !checkoutEnabled ? styles.planCardDisabled : ""} ${isActive ? styles.planCardActive : ""}`}
              style={{
                transform: isActive ? "scale(0.97)" : "scale(1)",
              }}
            >
              {checkoutEnabled && <input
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
              />}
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
                {accessTerm}
                {renews && pkg.id === "yearly" && yearlySavings > 0 && (
                  <p>{lang === "th"
                    ? `ราคาต่ำกว่าการจ่ายรายเดือน 12 ครั้ง ${yearlySavings}%`
                    : `${yearlySavings}% less than 12 monthly charges`}</p>
                )}
              </div>

              {/* ── Select Card CTA (F-21) ── */}
              {checkoutEnabled && <label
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
                  lang === "th" ? "เลือกไม่ได้กับแพ็กเกจปัจจุบัน" : "Not available with your current plan"
                ) : (
                  lang === "th" ? `เลือก ${planName}` : `Select ${planName}`
                )}
              </label>}
            </div>
          );
        })}
        </div>
      </fieldset>

      {/* ── Single Checkout CTA (F-21) ── */}
      {checkoutEnabled && (() => {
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
                ? "หน้าชำระเงินดำเนินการโดย Stripe"
                : "Checkout is handled by Stripe"}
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
