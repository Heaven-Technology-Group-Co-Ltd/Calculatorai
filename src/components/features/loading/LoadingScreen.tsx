"use client";

import Link from "next/link";
import type { Lang } from "@/types/locale";
import { uiTranslations } from "@/lib/translations";
import styles from "./LoadingScreen.module.css";

interface LoadingScreenProps {
  mode: "checking" | "calculator" | "sign-in";
  onEnter: () => void;
  lang: Lang;
}

export function LoadingScreen({ mode, onEnter, lang }: LoadingScreenProps) {
  return (
    <main className={styles.container} aria-labelledby="calculator-intro-title">
      <div className={styles.center}>
        <div className={styles.brandWrap}>
          <h1 id="calculator-intro-title" className={styles.brand} lang="en">
            Calculatorai <span className={styles.brandDot} aria-hidden="true">·</span>
            <span className={styles.brandSub}> MATH CALCULATOR</span>
          </h1>
          <div className={styles.accentRule} aria-hidden="true" />
        </div>

        {mode === "checking" && (
          <p className={styles.statusText} role="status">
            {uiTranslations.splashCheckingSession[lang]}
          </p>
        )}
        {mode === "calculator" && (
          <button type="button" className={styles.entryAction} onClick={onEnter}>
            {uiTranslations.splashOpenCalculator[lang]}
          </button>
        )}
        {mode === "sign-in" && (
          <Link className={styles.entryAction} href="/login" onClick={onEnter}>
            {uiTranslations.splashSignInFirst[lang]}
          </Link>
        )}
      </div>
    </main>
  );
}
