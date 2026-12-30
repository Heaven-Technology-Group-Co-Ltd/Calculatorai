import React from "react";
import { describe, expect, it, vi } from "vitest";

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
  };
});
const apiGet = vi.hoisted(() => { let calls = 0; return vi.fn(async () => { calls += 1; if (calls > 1) return new Promise(() => {}); return { site_name: "Calc", description: "Desc" }; }); });
const apiPost = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/api-client", () => ({ apiGet, apiPost, ClientApiError: class extends Error {} }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("../i18n/useDashboardT", () => ({ useDashboardT: () => ({ t: (key: string) => key }) }));
import { GeneralSettings } from "./GeneralSettings";

type El = React.ReactElement<Record<string, unknown>>;
function walk(node: React.ReactNode, out: El[] = []): El[] {
  if (node == null || typeof node !== "object") return out;
  if (Array.isArray(node)) { node.forEach((n) => walk(n, out)); return out; }
  if (!React.isValidElement(node)) return out;
  const el = node as El;
  out.push(el);
  if (el.props.children !== undefined) walk(el.props.children as React.ReactNode, out);
  return out;
}
async function renderSettings(props: Record<string, unknown> = {}) {
  let node: React.ReactNode = null;
  for (let i = 0; i < 20; i++) {
    harness.index = 0; harness.dirty = false; harness.effects = [];
    node = (GeneralSettings as unknown as (p: Record<string, unknown>) => React.ReactNode)(props);
    harness.effects.forEach((e) => e());
    await new Promise((r) => setTimeout(r, 0));
    if (!harness.dirty) break;
  }
  return walk(node);
}

describe("GeneralSettings dirty guard", () => {
  it("disables Save until a field changes and reports dirty state", async () => {
    harness.slots = []; harness.index = 0; const onDirty = vi.fn();
    const first = await renderSettings({ onDirtyChange: onDirty });
    const save = first.find((el) => el.type === "button" && el.props.children === "dashboard.common.save")!;
    expect(save.props.disabled).toBe(true);
    const nameInput = first.find((el) => el.props.id === "general-site-name")!;
    (nameInput.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "New Calc" } });
    const second = await renderSettings({ onDirtyChange: onDirty });
    const save2 = second.find((el) => el.type === "button" && el.props.children === "dashboard.common.save")!;
    expect(save2.props.disabled).toBe(false);
    expect(onDirty).toHaveBeenLastCalledWith(true);
  });
});
