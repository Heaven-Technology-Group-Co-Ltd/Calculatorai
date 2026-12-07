import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryItem } from "@/hooks/useHistory";
import type { HistorySidebarProps } from "@/components/features/history/HistorySidebar.data";
import type { FormulaResult } from "@/types/formulas";

const renderState = vi.hoisted(() => ({
  active: null as { slots: unknown[]; index: number; updated: boolean; effects: (() => unknown)[] } | null,
  history: [] as HistoryItem[],
  clearCurrentHistory: () => {},
}));

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof React>();
  return {
    ...react,
    useState<T>(initial: T | (() => T)) {
      const owner = renderState.active!;
      const slot = owner.index++;
      if (!(slot in owner.slots)) owner.slots[slot] = typeof initial === "function" ? (initial as () => T)() : initial;
      const set = (value: T | ((previous: T) => T)) => {
        const next = typeof value === "function" ? (value as (previous: T) => T)(owner.slots[slot] as T) : value;
        if (!Object.is(next, owner.slots[slot])) owner.updated = true;
        owner.slots[slot] = next;
      };
      return [owner.slots[slot], set];
    },
    useRef<T>(initial: T) {
      const owner = renderState.active!;
      const slot = owner.index++;
      return (owner.slots[slot] ??= { current: initial });
    },
    useEffect: (effect: () => unknown) => renderState.active!.effects.push(effect),
    useId: () => "history-test-card",
    useMemo: <T,>(compute: () => T) => compute(),
    useCallback: <T,>(callback: T) => callback,
  };
});

vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: null }) } }));
vi.mock("@/lib/LanguageContext", () => ({ useLanguage: () => ({ language: "en", setLanguage: vi.fn() }) }));
vi.mock("@/hooks/useHistory", () => ({
  MAX_HISTORY: 100,
  useHistory: () => ({
    history: renderState.history,
    source: "tab",
    canChange: true,
    changeError: null,
    loadStatus: "ready",
    reloadHistory: vi.fn(),
    addToHistory: (result: FormulaResult) => renderState.history.unshift({
      ...result,
      id: String(renderState.history.length + 1),
      ts: renderState.history.length + 1,
    }),
    clearAll: renderState.clearCurrentHistory,
    deleteItem: vi.fn(),
  }),
}));

import { AppShell } from "@/components/AppShell";
import { HistorySidebar } from "@/components/features/history/HistorySidebar";
import { HomeHero } from "@/components/HomeHero";
import { ConfirmModal } from "@/components/ConfirmModal";
import { FormulaCard } from "./FormulaCard";
import { FormulaGrid } from "./FormulaGrid";

function hookHost() {
  const host = { slots: [] as unknown[], index: 0, effects: [] as (() => unknown)[], updated: false };
  return <T,>(render: () => T): T => {
    for (let attempt = 0; attempt < 10; attempt++) {
      host.index = 0;
      host.effects = [];
      host.updated = false;
      renderState.active = host;
      try {
        const output = render();
        for (const effect of host.effects) effect();
        if (!host.updated) return output;
      } finally {
        renderState.active = null;
      }
    }
    throw new Error("Component did not settle");
  };
}

function find(node: React.ReactNode, predicate: (node: React.ReactElement<Record<string, unknown>>) => boolean): React.ReactElement<Record<string, unknown>> {
  const scan = (value: React.ReactNode): React.ReactElement<Record<string, unknown>> | undefined => {
    if (Array.isArray(value)) {
      for (const child of value) {
        const found = scan(child);
        if (found) return found;
      }
    }
    if (!React.isValidElement<Record<string, unknown>>(value)) return;
    return predicate(value) ? value : scan(value.props.children as React.ReactNode);
  };
  const result = scan(node);
  if (!result) throw new Error("Expected element was not rendered");
  return result;
}

function calculator() {
  const shell = hookHost();
  let card = hookHost();
  let cardKey: React.Key | null | undefined;
  const renderCard = () => {
    const grid = find(shell(AppShell), (element) => element.type === FormulaGrid);
    const square = find(FormulaGrid(grid.props as unknown as React.ComponentProps<typeof FormulaGrid>),
      (element) => element.type === FormulaCard && (element.props.formula as { id: string }).id === "geo_sq");
    if (square.key !== cardKey) {
      cardKey = square.key;
      card = hookHost();
    }
    const render = (FormulaCard as unknown as { type: (props: typeof square.props) => React.ReactNode }).type;
    return card(() => render(square.props));
  };
  const input = () => find(renderCard(), (element) => element.type === "input").props;
  const button = (match: (props: Record<string, unknown>) => boolean) => {
    const control = find(renderCard(), (element) => element.type === "button" && match(element.props));
    (control.props.onClick as () => void)();
  };
  return {
    expand: () => button((props) => "aria-expanded" in props),
    enter: (value: string) => (input().onChange as (event: { target: { value: string } }) => void)({ target: { value } }),
    value: () => input().value,
    calculate: () => {
      const form = find(renderCard(), (element) => element.type === "form");
      (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
    },
    restore: (item: HistoryItem) => {
      const sidebar = find(shell(AppShell), (element) => element.type === HistorySidebar);
      (sidebar.props.onRestore as HistorySidebarProps["onRestore"])(item);
    },
    hideAndRemount: () => {
      const hero = find(shell(AppShell), (element) => element.type === HomeHero);
      const search = hero.props.setSearchQuery as (query: string) => void;
      search("not-a-formula-987987");
      const empty = find(shell(AppShell), (element) => element.type === FormulaGrid);
      expect(empty.props.formulas).toEqual([]);
      card = hookHost();
      cardKey = undefined;
      search("");
    },
    confirmation: () => find(shell(AppShell), (element) => element.type === ConfirmModal).props,
    startClear: () => {
      const sidebar = find(shell(AppShell), (element) => element.type === HistorySidebar);
      (sidebar.props.onClearAll as () => void)();
    },
    confirmClear: () => {
      const confirm = find(shell(AppShell), (element) => element.type === ConfirmModal);
      (confirm.props.onConfirm as () => void)();
    },
  };
}

describe("formula history and active inputs", () => {
  beforeEach(() => {
    renderState.history = [];
    renderState.clearCurrentHistory = () => { renderState.history = []; };
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn(), requestAnimationFrame: vi.fn(), cancelAnimationFrame: vi.fn() });
    vi.stubGlobal("document", { body: { style: {} } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lets an edited side produce a fresh result after a previous result is saved", () => {
    const ui = calculator();
    ui.expand();
    ui.enter("3");
    ui.calculate();
    expect(renderState.history[0]).toMatchObject({ inputs: { s: "3" }, result: "9" });
    ui.enter("4");
    expect(ui.value()).toBe("4");
    ui.calculate();
    expect(renderState.history[0]).toMatchObject({ inputs: { s: "4" }, result: "16" });
  });

  it("restores exactly the selected row and can restore the same row again after editing", () => {
    const item = (s: string, ts: number): HistoryItem => ({
      id: String(ts), calcId: "geo_sq", calcTitle: "Square Area",
      inputs: { s }, result: String(Number(s) ** 2), unit: "sq. units", ts,
    });
    const latest = item("5", 2);
    const earlier = item("3", 1);
    renderState.history = [latest, earlier];
    const ui = calculator();
    ui.expand();
    expect(ui.value()).toBe("");
    ui.restore(latest);
    expect(ui.value()).toBe("5");
    ui.restore(earlier);
    expect(ui.value()).toBe("3");
    ui.enter("4");
    expect(ui.value()).toBe("4");
    ui.restore(earlier);
    expect(ui.confirmation().show).toBe(true);
    expect(ui.confirmation().message).toContain("Square Area");
    expect(ui.value()).toBe("4");
    (ui.confirmation().onClose as () => void)();
    expect(ui.value()).toBe("4");
    ui.restore(earlier);
    (ui.confirmation().onConfirm as () => void)();
    expect(ui.value()).toBe("3");
    ui.enter("6");
    ui.startClear();
    ui.confirmClear();
    expect(ui.value()).toBe("6");
    expect(renderState.history).toEqual([]);
    ui.hideAndRemount();
    expect(ui.value()).toBe("6");
  });
  it("keeps a draft through a search remount without restoring another history entry", () => {
    const ui = calculator();
    ui.expand();
    ui.enter("27.5");
    ui.hideAndRemount();
    expect(ui.value()).toBe("27.5");
    ui.calculate();
    expect(renderState.history[0]).toMatchObject({ inputs: { s: "27.5" }, result: "756.25" });
  });
  it("does not clear a different history scope after a confirmation was opened", () => {
    const ui = calculator();
    ui.startClear();
    const clearDifferentScope = vi.fn();
    renderState.clearCurrentHistory = clearDifferentScope;
    ui.confirmClear();
    expect(clearDifferentScope).not.toHaveBeenCalled();
  });
});
