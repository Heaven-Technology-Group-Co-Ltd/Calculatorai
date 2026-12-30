import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({ slots: [] as unknown[], index: 0, dirty: false, error: null as unknown, detail: null as Record<string, unknown> | null }));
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
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
});
const apiPost = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/api-client", () => ({ apiPost, apiGet: vi.fn(), ClientApiError: class extends Error {} }));
vi.mock("swr", () => ({ default: () => ({ data: harness.detail, error: harness.error, isLoading: false, mutate: vi.fn() }) }));
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: { user: { id: "admin-1" } } }) } }));
vi.mock("@/hooks/useDialog", () => ({ useDialog: () => ({ dialogRef: { current: null }, dialogProps: {} }) }));
vi.mock("../i18n/useDashboardT", () => ({
  useDashboardT: () => ({
    t: (key: string, params?: Record<string, string>) => {
      let v: string = ({ "dashboard.confirm.impersonate.confirm": "Confirm impersonate", "dashboard.confirm.impersonate.message": "Browse as {name}?" } as Record<string, string>)[key] ?? key;
      if (params) for (const [k, val] of Object.entries(params)) v = v.replace(`{${k}}`, String(val));
      return v;
    },
  }),
}));
import { UserDetailModal } from "./UserDetailModal";

type El = React.ReactElement<Record<string, unknown>>;
function walk(node: React.ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) { node.forEach((n) => walk(n, out)); return out; }
  if (!React.isValidElement(node)) return out;
  const el = node as El;
  out.push(el);
  walk(el.props.children as React.ReactNode, out);
  return out;
}
const detail = { id: "2", email: "user@example.com", name: "User", status: "active", plan: "basic", created_at: "2026-01-01", last_seen_at: null };
const user = { id: "2", email: "user@example.com", name: "User", status: "active" as const, plan: "basic", created_at: "2026-01-01", last_seen_at: null };
function renderModal() {
  let node: React.ReactNode = null;
  for (let i = 0; i < 10; i++) {
    harness.index = 0; harness.dirty = false;
    node = (UserDetailModal as unknown as (p: Record<string, unknown>) => React.ReactNode)({ user, onClose: vi.fn() });
    if (!harness.dirty) break;
  }
  return walk(node);
}

describe("Impersonate confirm flow", () => {
  beforeEach(() => { harness.slots = []; harness.index = 0; harness.detail = detail; harness.error = null; apiPost.mockClear(); });
  it("requires a second click and shows the target name before impersonating", async () => {
    const first = renderModal();
    const btn = first.find((el) => el.type === "button" && el.props.children === "Impersonate")!;
    await (btn.props.onClick as () => Promise<void>)();
    expect(apiPost).not.toHaveBeenCalled();
    const after = renderModal();
    expect(after.some((el) => String(el.props.children).includes("Browse as User?"))).toBe(true);
    const confirm = after.find((el) => el.type === "button" && el.props.children === "Confirm impersonate")!;
    expect(confirm).toBeTruthy();
  });
});
