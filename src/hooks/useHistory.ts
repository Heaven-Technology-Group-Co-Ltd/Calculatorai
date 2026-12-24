"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { authClient } from "@/lib/auth-client";
import { createHistoryStore, type HistoryScope } from "@/lib/calculator-history-store";

export { MAX_HISTORY } from "@/lib/calculator-history-store";
export type { HistoryItem } from "@/lib/calculator-history-store";

export function useHistory() {
  const { data: session, isPending } = authClient.useSession();
  const userId = session?.user?.id;
  const scope: HistoryScope = isPending ? "checking" : userId ? `account:${userId}` : session ? "checking" : "tab";
  const store = useMemo(() => createHistoryStore(scope), [scope]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getInitialSnapshot);
  useEffect(() => { void store.reload(); }, [store]);

  return {
    ...snapshot,
    reloadHistory: store.reload,
    addToHistory: store.add,
    deleteItem: store.deleteItem,
    clearAll: store.clearAll,
  };
}
