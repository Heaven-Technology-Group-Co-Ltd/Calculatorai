"use client";

import { useState, useEffect, useCallback } from "react";
import { authClient } from "@/lib/auth-client";
import { LoadingScreen } from "@/components/features/loading/LoadingScreen";
import { useLanguage } from "@/lib/LanguageContext";

const STORAGE_KEY = "splash_seen";

export function SplashGate({ children }: { children: React.ReactNode }) {
  const [showSplash, setShowSplash] = useState(true);
  const { language: lang } = useLanguage();
  const { data: session, isPending } = authClient.useSession();
  const mode = session ? "calculator" : isPending ? "checking" : "sign-in";

  useEffect(() => {
    try {
      // Keep the existing one-time, per-tab introduction, without depending
      // on browser storage being enabled.
      if (sessionStorage.getItem(STORAGE_KEY)) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setShowSplash(false);
      }
    } catch {
      // Storage can be unavailable in privacy-restricted browsers.
    }
  }, []);

  const handleEnter = useCallback(() => {
    if (mode === "checking") return;
    try {
      sessionStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // Storage is only for remembering the introduction; navigation still works.
    }
    if (mode === "calculator") setShowSplash(false);
  }, [mode]);

  if (!showSplash) return <>{children}</>;

  return <LoadingScreen mode={mode} onEnter={handleEnter} lang={lang} />;
}
