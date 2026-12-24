import { apiGet, apiPost, apiDelete } from "@/lib/api-client";
import { decodeHistoryExpression, type HistoryResultEntry } from "@/lib/history-payload";

export type HistoryScope = "checking" | "tab" | `account:${string}`;
type SaveStatus = "pending" | "unconfirmed";

export interface HistoryItem {
  id: string;
  calcId: string;
  calcTitle: string;
  inputs: Record<string, string>;
  result: string;
  unit: string;
  results?: HistoryResultEntry[];
  ts: number;
  saveStatus?: SaveStatus;
}

export interface HistorySnapshot {
  source: "checking" | "tab" | "account";
  loadStatus: "loading" | "ready" | "error";
  changeError: "delete" | "clear" | "tab" | null;
  canChange: boolean;
  history: HistoryItem[];
}

export const MAX_HISTORY = 100;
const STORAGE_KEY = "math_calc_history_v3";
const HISTORY_TIMEOUT_MS = 12_000;
let fallbackIdCounter = 0;

function createOptimisticId() {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  fallbackIdCounter += 1;
  return `local-${Date.now()}-${fallbackIdCounter}`;
}

async function historyRequest<T>(request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HISTORY_TIMEOUT_MS);
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

function mapApiRow(row: Record<string, unknown>): HistoryItem {
  if (!row || typeof row !== "object" || row.id == null) throw new Error("Invalid history entry");
  const decoded = decodeHistoryExpression(row.expression);
  const mapped: HistoryItem = {
    id: String(row.id),
    calcId: decoded?.calcId ?? "",
    calcTitle: decoded?.calcTitle ?? String(row.expression ?? ""),
    inputs: decoded?.inputs ?? {},
    result: String(row.result ?? ""),
    unit: decoded?.unit ?? "",
    ts: new Date(String(row.timestamp)).getTime(),
  };
  if (decoded?.results?.length) mapped.results = decoded.results;
  return mapped;
}

function mergeRows(...lists: HistoryItem[][]) {
  const unique = new Map<string, HistoryItem>();
  for (const list of lists) for (const item of list) if (!unique.has(item.id)) unique.set(item.id, item);
  return [...unique.values()].sort((a, b) => b.ts - a.ts).slice(0, MAX_HISTORY);
}

/** Each identity owns its own snapshot and in-flight results. No account rows go into tab storage. */
export function createHistoryStore(scope: HistoryScope) {
  const account = scope.startsWith("account:");
  const ownerId = account ? scope.slice("account:".length) : null;
  const source = account ? "account" : scope === "tab" ? "tab" : "checking";
  const initial: HistorySnapshot = {
    source, loadStatus: "loading", changeError: null, canChange: false, history: [],
  };
  let snapshot = initial;
  let rows: HistoryItem[] = [];
  let local: HistoryItem[] = [];
  let pending = 0;
  let changing = false;
  let duringRead: HistoryItem[] | null = null;
  const listeners = new Set<() => void>();

  function emit(update: Partial<HistorySnapshot> = {}) {
    snapshot = { ...snapshot, ...update, history: mergeRows(local, rows) };
    snapshot.canChange = source === "tab" || (account && snapshot.loadStatus === "ready" && !snapshot.changeError && !changing && pending === 0);
    listeners.forEach((listener) => listener());
  }

  function persistTab() {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
      return null;
    } catch {
      return "tab" as const;
    }
  }

  function belongsToOwner(row: Record<string, unknown>) {
    return row?.user_id === ownerId;
  }

  async function reload() {
    if (scope === "checking" || changing || duringRead) return;
    if (scope === "tab") {
      if (snapshot.loadStatus === "ready") return;
      try {
        const stored: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]");
        if (!Array.isArray(stored)) throw new Error("Invalid tab history");
        rows = mergeRows(rows, stored);
        emit({ loadStatus: "ready", changeError: null });
      } catch {
        emit({ loadStatus: "error" });
      }
      return;
    }

    duringRead = [];
    emit({ loadStatus: "loading", changeError: null });
    try {
      const entries = await historyRequest((signal) =>
        apiGet<Record<string, unknown>[]>("/api/history", { cache: "no-store", signal })
      );
      if (!Array.isArray(entries) || entries.some((entry) => !belongsToOwner(entry))) {
        throw new Error("Invalid account history response");
      }
      rows = mergeRows(duringRead, entries.map(mapApiRow));
      emit({ loadStatus: "ready", changeError: null });
    } catch {
      emit({ loadStatus: "error" });
    } finally {
      duringRead = null;
    }
  }

  async function add(item: Omit<HistoryItem, "id" | "ts" | "saveStatus">) {
    if (scope === "checking") return;
    const entry: HistoryItem = { ...item, id: createOptimisticId(), ts: Date.now() };
    if (!account) {
      if (snapshot.loadStatus === "loading") await reload();
      rows = mergeRows([entry], rows);
      emit({ loadStatus: "ready", changeError: persistTab() });
      return;
    }

    // A calculation made while clearing history must not race that DELETE.
    // Keep the result available to restore locally rather than silently losing it.
    local = mergeRows([{ ...entry, saveStatus: changing ? "unconfirmed" : "pending" }], local);
    if (changing) {
      emit();
      return;
    }

    pending += 1;
    emit();
    try {
      const row = await historyRequest((signal) =>
        apiPost<Record<string, unknown>>("/api/history", item, { signal })
      );
      if (!belongsToOwner(row)) throw new Error("Invalid account history acknowledgement");
      const confirmed = mapApiRow(row);
      local = local.filter((candidate) => candidate.id !== entry.id);
      rows = mergeRows([confirmed], rows);
      if (duringRead) duringRead = mergeRows([confirmed], duringRead);
    } catch {
      // No blind POST retry: the request may have been committed before its response was lost.
      local = local.map((candidate) => candidate.id === entry.id ? { ...candidate, saveStatus: "unconfirmed" } : candidate);
    } finally {
      pending -= 1;
      emit();
    }
  }

  async function remove(id?: string) {
    const entry = id === undefined ? undefined : snapshot.history.find((item) => item.id === id);
    if (id !== undefined && !entry) return;
    if (entry?.saveStatus === "unconfirmed") {
      local = local.filter((item) => item.id !== id);
      emit();
      return;
    }
    if (!snapshot.canChange) return;
    if (!account) {
      rows = id === undefined ? [] : rows.filter((item) => item.id !== id);
      emit({ loadStatus: "ready", changeError: persistTab() });
      return;
    }

    const before = new Set(local.map((item) => item.id));
    changing = true;
    emit({ changeError: null });
    let changeError: HistorySnapshot["changeError"] = null;
    try {
      const path = id === undefined ? "/api/history" : `/api/history/${encodeURIComponent(id)}`;
      const result = await historyRequest((signal) =>
        apiDelete<{ deleted?: boolean; cleared?: boolean }>(path, undefined, { signal })
      );
      if (id === undefined ? result?.cleared !== true : result?.deleted !== true) throw new Error("Missing delete acknowledgement");
      rows = id === undefined ? [] : rows.filter((item) => item.id !== id);
      if (id === undefined) local = local.filter((item) => !before.has(item.id));
    } catch {
      changeError = id === undefined ? "clear" : "delete";
    } finally {
      changing = false;
      emit({ changeError });
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    getInitialSnapshot: () => initial,
    reload,
    add,
    deleteItem: (id: string) => remove(id),
    clearAll: () => remove(),
  };
}
