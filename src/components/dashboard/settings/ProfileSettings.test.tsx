import React from "react";
import { describe, expect, it, vi } from "vitest";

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
  };
});
const apiPut = vi.hoisted(() => vi.fn(async () => undefined));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
const session = vi.hoisted(() => ({
  refetch: vi.fn(async () => undefined),
  data: { user: { id: "admin-1", name: "Ada Admin", email: "ada@example.com" } },
}));
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: session.data, refetch: session.refetch }) } }));
vi.mock("@/lib/api-client", () => ({ apiPut, ClientApiError: class extends Error {} }));
vi.mock("@/components/ui/Toast", () => ({ useToast: () => toast }));
vi.mock("../i18n/useDashboardT", () => ({ useDashboardT: () => ({ t: (key: string) => key }) }));
import { ProfileSettings } from "./ProfileSettings";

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
function render(props: Record<string, unknown> = {}) {
  harness.index = 0; harness.dirty = false;
  return walk((ProfileSettings as unknown as (p: Record<string, unknown>) => React.ReactNode)(props));
}
function findInput(els: El[], id: string) {
  return els.find((el) => el.type === "input" && el.props.id === id)!;
}
function findSave(els: El[]) {
  return els.find((el) => el.type === "button" && el.props.children === "dashboard.common.save")!;
}

describe("ProfileSettings prefill and dirty guard", () => {
  it("prefills real session name and email, with a read-only email and disabled Save", () => {
    harness.slots = [];
    const els = render();
    const nameInput = findInput(els, "profile-display-name");
    const emailInput = findInput(els, "profile-email");
    expect(nameInput.props.value).toBe("Ada Admin");
    expect(emailInput.props.value).toBe("ada@example.com");
    expect(emailInput.props.readOnly).toBe(true);
    expect(findSave(els).props.disabled).toBe(true);
  });

  it("enables Save after editing the display name and reports dirty state", () => {
    harness.slots = [];
    const onDirty = vi.fn();
    render({ onDirtyChange: onDirty });
    const nameInput = findInput(render({ onDirtyChange: onDirty }), "profile-display-name");
    (nameInput.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "Ada Lovelace" } });
    const after = render({ onDirtyChange: onDirty });
    expect(findSave(after).props.disabled).toBe(false);
    expect(onDirty).toHaveBeenLastCalledWith(true);
  });

  it("saves the trimmed name, shows Saved, refreshes the session, and resets Saved when edited again", async () => {
    harness.slots = [];
    apiPut.mockClear();
    session.refetch.mockClear();
    toast.showToast.mockClear();
    const onDirty = vi.fn();
    render({ onDirtyChange: onDirty });
    const input = findInput(render({ onDirtyChange: onDirty }), "profile-display-name");
    (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "  New Name  " } });
    const withDraft = render({ onDirtyChange: onDirty });
    await (findSave(withDraft).props.onClick as () => Promise<void>)();
    expect(apiPut).toHaveBeenCalledWith("/api/users/admin-1", { name: "New Name" });
    expect(session.refetch).toHaveBeenCalledTimes(1);
    const saved = render({ onDirtyChange: onDirty });
    expect(saved.some((el) => el.props.role === "status")).toBe(true);
    const savedInput = findInput(saved, "profile-display-name");
    expect(savedInput.props.value).toBe("New Name");
    (savedInput.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "Another Name" } });
    const reEdited = render({ onDirtyChange: onDirty });
    expect(reEdited.some((el) => el.props.role === "status")).toBe(false);
    expect(findSave(reEdited).props.disabled).toBe(false);
  });

  it.each(["", "   "])("disables Save, blocks the request, and shows an inline alert for blank name %j", async (blank) => {
    harness.slots = [];
    apiPut.mockClear();
    session.refetch.mockClear();
    const onDirty = vi.fn();
    render({ onDirtyChange: onDirty });
    const input = findInput(render({ onDirtyChange: onDirty }), "profile-display-name");
    (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: blank } });
    const after = render({ onDirtyChange: onDirty });
    expect(findSave(after).props.disabled).toBe(true);
    await (findSave(after).props.onClick as () => Promise<void>)();
    expect(apiPut).not.toHaveBeenCalled();
    expect(session.refetch).not.toHaveBeenCalled();
    const alert = after.find((el) => el.props.role === "alert");
    expect(alert).toBeTruthy();
    expect(alert!.props.id).toBe("profile-display-name-error");
    expect(findInput(after, "profile-display-name").props["aria-describedby"]).toBe("profile-display-name-error");
    expect(findInput(after, "profile-display-name").props["aria-invalid"]).toBe(true);
  });

  it("keeps the successful save state when the session refetch rejects", async () => {
    harness.slots = [];
    apiPut.mockClear();
    session.refetch.mockClear();
    session.refetch.mockRejectedValueOnce(new Error("session unavailable"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    render();
    const input = findInput(render(), "profile-display-name");
    (input.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: "New Name" } });
    await (findSave(render()).props.onClick as () => Promise<void>)();
    const after = render();
    expect(after.some((el) => el.props.role === "status")).toBe(true);
    expect(after.some((el) => el.props.role === "alert")).toBe(false);
    expect(session.refetch).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});
