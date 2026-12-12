"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const MOBILE_QUERY = "(max-width: 900px)";

/** Keeps focus on a visible control when the desktop/mobile menu changes. */
export function useResponsiveMenu({ panelId, triggerId, contentId, initialOpen = false }: {
  panelId: string;
  triggerId: string;
  contentId: string;
  initialOpen?: boolean;
}) {
  const [isMobile, setIsMobile] = useState(false);
  const [open, setOpen] = useState(initialOpen);
  const restoreForResize = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(MOBILE_QUERY);
    const update = () => {
      const active = document.activeElement;
      const panel = document.getElementById(panelId);
      restoreForResize.current = Boolean(panel?.contains(active) || active?.id === triggerId);
      setOpen(false);
      setIsMobile(query.matches);
    };
    if (query.matches) update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [panelId, triggerId]);

  useEffect(() => {
    if (!restoreForResize.current) return;
    restoreForResize.current = false;
    const trigger = document.getElementById(triggerId);
    const target = trigger?.getClientRects().length ? trigger : document.getElementById(contentId);
    target?.focus({ preventScroll: true });
  }, [isMobile, triggerId, contentId]);

  const close = useCallback(() => {
    // Native dialogs restore focus automatically. The desktop sidebar is non-modal.
    if (!isMobile && document.getElementById(panelId)?.contains(document.activeElement)) {
      document.getElementById(triggerId)?.focus({ preventScroll: true });
    }
    setOpen(false);
  }, [isMobile, panelId, triggerId]);

  const toggle = useCallback(() => {
    if (open) close();
    else {
      // Safari does not consistently focus buttons on pointer activation.
      document.getElementById(triggerId)?.focus({ preventScroll: true });
      setOpen(true);
    }
  }, [open, close, triggerId]);

  return { isMobile, open, close, toggle };
}
