import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({ slots: [] as unknown[], index: 0, dirty: false, effects: [] as (() => unknown)[] }));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof React>();
  return {
    ...react,
    useState<T>(initial: T | (() => T)) {
      const slot = harness.index++;
      if (!(slot in harness.slots)) harness.slots[slot] = typeof initial === "function" ? (initial as () => T)() : initial;
      const set = (value: T | ((previous: T) => T)) => {
        const next = typeof value === "function" ? (value as (previous: T) => T)(harness.slots[slot] as T) : value;
        if (!Object.is(next, harness.slots[slot])) harness.dirty = true;
        harness.slots[slot] = next;
      };
      return [harness.slots[slot], set];
    },
    useEffect: (fn: () => unknown) => { harness.effects.push(fn); },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
});
const apiDelete = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/api-client", () => ({ apiDelete, apiPost: vi.fn(), ClientApiError: class extends Error {} }));
vi.mock("@/lib/fetcher", () => ({ fetcher: vi.fn(async () => [{ id: "w1", url: "https://example.com/hook" }]) }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("../i18n/useDashboardT", () => ({
  useDashboardT: () => ({
    t: (key: string, params?: Record<string, string>) => {
      let v: string = ({
        "dashboard.confirm.webhook.message": "Delete {url}? This cannot be undone.",
        "dashboard.confirm.webhook.confirm": "Delete webhook",
        "dashboard.common.cancel": "Cancel",
        "dashboard.settings.webhooks.delete": "Delete",
        "dashboard.settings.webhooks.test": "Test",
        "dashboard.error.loadFailed": "Failed to load data",
        "dashboard.error.retry": "Retry",
      } as Record<string, string>)[key] ?? key;
      if (params) for (const [k, val] of Object.entries(params)) v = v.replace(`{${k}}`, String(val));
      return v;
    },
  }),
}));
import { WebhookManager } from "./WebhookManager";

type El = React.ReactElement<Record<string, unknown>>;
function walk(node: React.ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) { node.forEach((n) => walk(n, out)); return out; }
  if (!React.isValidElement(node)) return out;
  const el = node as El;
  out.push(el);
  walk(el.props.children as React.ReactNode, out);
  return out;
}
async function renderManager() {
  let node: React.ReactNode = null;
  for (let i = 0; i < 10; i++) {
    harness.index = 0; harness.dirty = false; harness.effects = [];
    node = (WebhookManager as unknown as (p: Record<string, unknown>) => React.ReactNode)({});
    harness.effects.forEach((e) => e());
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!harness.dirty) break;
  }
  return walk(node);
}

describe("Webhook delete confirm flow", () => {
  beforeEach(() => { harness.slots = []; harness.index = 0; apiDelete.mockClear(); });
  it("names the URL and waits for confirm or cancel", async () => {
    const initial = await renderManager();
    const del = initial.find((el) => el.type === "button" && el.props["aria-label"] === "Delete: https://example.com/hook")!;
    expect(del).toBeTruthy();
    (del.props.onClick as () => void)();
    const after = await renderManager();
    expect(after.some((el) => String(el.props.children).includes("Delete https://example.com/hook? This cannot be undone."))).toBe(true);
    expect(apiDelete).not.toHaveBeenCalled();
    const cancel = after.find((el) => el.type === "button" && el.props.children === "Cancel")!;
    (cancel.props.onClick as () => void)();
    expect((await renderManager()).some((el) => String(el.props.children).includes("Delete https://example.com/hook?"))).toBe(false);
    const del2 = (await renderManager()).find((el) => el.type === "button" && String(el.props["aria-label"] ?? "").startsWith("Delete:"))!;
    (del2.props.onClick as () => void)();
    const confirm = (await renderManager()).find((el) => el.type === "button" && el.props.children === "Delete webhook")!;
    await (confirm.props.onClick as () => Promise<void>)();
    expect(apiDelete).toHaveBeenCalledWith("/api/settings/webhooks/w1");
  });
});
