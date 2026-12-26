import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({ slots: [] as unknown[], index: 0, dirty: false }));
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
const actionState = vi.hoisted(() => ({ run: vi.fn(async () => undefined) }));
vi.mock("@/hooks/useAction", () => ({ useAction: () => ({ submitting: false, error: null, code: null, run: actionState.run }) }));
vi.mock("@/hooks/useDialog", () => ({ useDialog: () => ({ dialogRef: { current: null }, dialogProps: {} }) }));
vi.mock("../i18n/useDashboardT", () => ({
  useDashboardT: () => ({
    t: (key: string, params?: Record<string, string>) => {
      const map: Record<string, string> = {
        "dashboard.modal.plan.change": "Change Plan",
        "dashboard.confirm.plan.confirm": "Confirm plan change",
        "dashboard.confirm.plan.message": "Change {name} from {from} to {to}?",
      };
      let v = map[key] ?? key;
      if (params) for (const [k, val] of Object.entries(params)) v = v.replace(`{${k}}`, String(val));
      return v;
    },
  }),
}));
import { UserActionDialog } from "./UserActionDialog";

const user = { id: "1", email: "user@example.com", name: "User", status: "active" as const, plan: "basic", created_at: "2026-01-01", last_seen_at: null };
type El = React.ReactElement<Record<string, unknown>>;
function walk(node: React.ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) { node.forEach((n) => walk(n, out)); return out; }
  if (!React.isValidElement(node)) return out;
  const el = node as El;
  out.push(el);
  walk(el.props.children as React.ReactNode, out);
  return out;
}
function renderDialog() {
  let node: React.ReactNode = null;
  for (let i = 0; i < 10; i++) {
    harness.index = 0; harness.dirty = false;
    node = (UserActionDialog as unknown as (p: Record<string, unknown>) => React.ReactNode)({ action: "plan", user, onClose: vi.fn(), onSuccess: vi.fn() });
    if (!harness.dirty) break;
  }
  return walk(node);
}

describe("Plan change confirm flow", () => {
  beforeEach(() => { harness.slots = []; harness.index = 0; actionState.run.mockClear(); });
  it("requires a second click before applying the plan change", async () => {
    const select = renderDialog().find((el) => el.type === "select")!;
    (select.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "pro" } });
    const first = renderDialog();
    const primary = first.find((el) => el.type === "button" && String(el.props.children) === "Change Plan")!;
    (primary.props.onClick as () => Promise<void>)();
    expect(actionState.run).not.toHaveBeenCalled();
    const after = renderDialog();
    expect(after.some((el) => String(el.props.children).includes("Change User from basic to pro?"))).toBe(true);
    const confirm = after.find((el) => el.type === "button" && el.props.children === "Confirm plan change")!;
    expect(confirm).toBeTruthy();
    await (confirm.props.onClick as () => Promise<void>)();
    expect(actionState.run).toHaveBeenCalledTimes(1);
  });
  it("resets the confirm step when the plan selection changes", () => {
    const select = renderDialog().find((el) => el.type === "select")!;
    (select.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "pro" } });
    const first = renderDialog();
    const primary = first.find((el) => el.type === "button" && String(el.props.children) === "Change Plan")!;
    (primary.props.onClick as () => Promise<void>)();
    expect(renderDialog().some((el) => el.props.children === "Confirm plan change")).toBe(true);
    const select2 = renderDialog().find((el) => el.type === "select")!;
    (select2.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "enterprise" } });
    const after = renderDialog();
    expect(after.some((el) => el.props.children === "Confirm plan change")).toBe(false);
    expect(after.some((el) => el.type === "button" && el.props.children === "Change Plan")).toBe(true);
  });
});
