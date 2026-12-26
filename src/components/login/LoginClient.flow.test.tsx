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
    useRef<T>(initial: T) { return { current: initial }; },
    useEffect: (fn: () => unknown) => { harness.effects.push(fn); },
    useLayoutEffect: (fn: () => unknown) => { harness.effects.push(fn); },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
});
const signInSocial = vi.hoisted(() => vi.fn(async () => { throw new Error("popup blocked"); }));
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: null }), signIn: { social: signInSocial } } }));
vi.mock("@/lib/api-client", () => ({ apiPost: vi.fn(), apiGet: vi.fn(), ClientApiError: class extends Error { status = 500; code = "X"; } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("framer-motion", async () => {
  const React = await import("react");
  const make = (tag: string) => (props: Record<string, unknown>) => {
    const { children, initial: _i, animate: _a, exit: _e, variants: _v, custom: _c, whileHover: _wh, whileTap: _wt, transition: _t, ...rest } = props;
    return React.createElement(tag, rest, children as React.ReactNode);
  };
  return { motion: new Proxy({}, { get: (_t, key) => make(key === "button" ? "button" : "div") }), AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children) };
});
vi.mock("@/components/ui/FormField", () => ({
  FormField: (props: Record<string, unknown>) => {
    const { id, label, hint, error, labelAction, endAdornment, invalid: _inv, describedById: _d, labelClassName: _lc, fieldClassName: _fc, ...inputProps } = props;
    return React.createElement("div", null,
      React.createElement("label", { htmlFor: id as string }, label as React.ReactNode),
      labelAction as React.ReactNode,
      React.createElement("input", { ...inputProps, id }),
      error ? React.createElement("span", { role: "alert" }, error as React.ReactNode) : null,
      endAdornment as React.ReactNode,
      hint as React.ReactNode);
  },
}));
vi.mock("@/lib/LanguageContext", async () => {
  const { uiTranslations } = await import("@/lib/translations");
  return { useLanguage: () => ({ language: "en", t: (key: string) => uiTranslations[key as keyof typeof uiTranslations]?.en ?? key }) };
});
import { LoginClient } from "./LoginClient";

type El = React.ReactElement<Record<string, unknown>>;
function walk(node: React.ReactNode, out: El[] = []): El[] {
  if (node == null || typeof node !== "object") return out;
  if (Array.isArray(node)) { node.forEach((n) => walk(n, out)); return out; }
  if (!React.isValidElement(node)) return out;
  const el = node as El;
  if (typeof el.type === "function") {
    try { walk((el.type as (p: Record<string, unknown>) => React.ReactNode)(el.props), out); return out; } catch { /* fall through */ }
  }
  out.push(el);
  if (el.props.children !== undefined) walk(el.props.children as React.ReactNode, out);
  return out;
}
function renderLogin() {
  let node: React.ReactNode = null;
  for (let i = 0; i < 12; i++) {
    harness.index = 0; harness.dirty = false; harness.effects = [];
    node = (LoginClient as unknown as () => React.ReactNode)();
    harness.effects.forEach((e) => e());
    if (!harness.dirty) break;
  }
  return walk(node);
}

describe("LoginClient Google flow", () => {
  beforeEach(() => { harness.slots = []; harness.index = 0; signInSocial.mockClear(); });
  it("clears loading and shows an error when Google sign-in throws", async () => {
    const initial = renderLogin();
    const google = initial.find((el) => String(el.props.className ?? "").includes("googleBtn") && typeof el.props.onClick === "function")!;
    expect(google.props.disabled).toBe(false);
    await (google.props.onClick as () => Promise<void>)();
    const after = renderLogin();
    const google2 = after.find((el) => String(el.props.className ?? "").includes("googleBtn") && typeof el.props.onClick === "function")!;
    expect(google2.props.disabled).toBe(false);
    expect(after.some((el) => el.props.role === "alert")).toBe(true);
  });
});
