"use client";

import { usePageView } from "@/lib/use-page-view";

/**
 * better-auth reads its own session cookie; no provider is needed. This
 * component only owns the page-view beacon for the root layout.
 */
export function SessionProvider({ children }: { children: React.ReactNode }) {
  usePageView();
  return <>{children}</>;
}
