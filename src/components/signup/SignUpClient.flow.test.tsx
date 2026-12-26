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
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
});
const apiPost = vi.hoisted(() => vi.fn(async () => undefined));
const signInSocial = vi.hoisted(() => vi.fn(async () => { throw new Error("popup blocked"); }));
vi.mock("@/lib/api-client", () => ({ apiPost, ClientApiError: class extends Error { status = 500; } }));
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: null }), signIn: { social: signInSocial } } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/LanguageContext", async () => {
  const { uiTranslations } = await import("@/lib/translations");
  return { useLanguage: () => ({ language: "en", t: (key: string) => uiTranslations[key as keyof typeof uiTranslations]?.en ?? key }) };
});
vi.mock("framer-motion", async () => {
  const React = await import("react");
  const make = (tag: string) => (props: Record<string, unknown>) => {
    const { children, initial: _i, animate: _a, exit: _e, variants: _v, custom: _c, whileHover: _wh, whileTap: _wt, transition: _t, ...rest } = props;
    return React.createElement(tag, rest, children as React.ReactNode);
  };
  const motion = new Proxy({}, { get: (_t, key) => make(key === "button" ? "button" : "div") });
  return { motion, AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children) };
});
vi.mock("@/components/ui/FormField", () => ({
  FormField: (props: Record<string, unknown>) => {
    const { id, label, hint, error, labelAction: _la, endAdornment, invalid: _inv, describedById: _d, labelClassName: _lc, fieldClassName: _fc, ...inputProps } = props;
    return React.createElement("div", null,
      React.createElement("label", { htmlFor: id as string }, label as React.ReactNode),
      React.createElement("input", { ...inputProps, id }),
      error ? React.createElement("span", { role: "alert" }, error as React.ReactNode) : null,
      endAdornment as React.ReactNode,
      hint as React.ReactNode);
  },
}));
import { SignUpClient } from "./SignUpClient";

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
function renderSignup() {
  let node: React.ReactNode = null;
  for (let i = 0; i < 12; i++) {
    harness.index = 0; harness.dirty = false; harness.effects = [];
    node = (SignUpClient as unknown as () => React.ReactNode)();
    harness.effects.forEach((e) => e());
    if (!harness.dirty) break;
  }
  return walk(node);
}

describe("SignUpClient flows", () => {
  beforeEach(() => { harness.slots = []; harness.index = 0; apiPost.mockClear(); signInSocial.mockClear(); });
  it("trims email and name before registering", async () => {
    const els = renderSignup();
    const inputBy = (id: string) => els.find((el) => el.type === "input" && el.props.id === id)!;
    const form = els.find((el) => el.type === "form")!;
    // Simulate typed values by manipulating input onChange handlers via the field's FormField markup: inputs expose onChange
    (inputBy("signup-name").props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "  Alice  " } });
    (inputBy("signup-email").props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "  alice@example.com  " } });
    (inputBy("signup-password").props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "Passw0rd!x" } });
    (inputBy("signup-confirm").props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "Passw0rd!x" } });
    const fresh = renderSignup();
    const freshForm = fresh.find((el) => el.type === "form")!;
    await (freshForm.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault: vi.fn() });
    expect(apiPost).toHaveBeenCalledWith("/api/auth/register", { name: "Alice", email: "alice@example.com", password: "Passw0rd!x" });
    expect(form).toBeTruthy();
  });
  it("shows loading/disabled and recovers from a Google failure", async () => {
    const initial = renderSignup();
    const google = initial.find((el) => String(el.props.className ?? "").includes("googleBtn") && typeof el.props.onClick === "function")!;
    expect(google.props.disabled).toBe(false);
    await (google.props.onClick as () => Promise<void>)();
    const afterError = renderSignup();
    expect(afterError.some((el) => el.props.role === "alert" && String(el.props.children).includes("Network error"))).toBe(true);
    const google2 = afterError.find((el) => String(el.props.className ?? "").includes("googleBtn") && typeof el.props.onClick === "function")!;
    expect(google2.props.disabled).toBe(false);
  });
});
