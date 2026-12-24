import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHistoryStore } from "./calculator-history-store";
import { encodeHistoryPayload } from "./history-payload";
import { ClientApiError, apiGet, apiPost, apiDelete } from "./api-client";

vi.mock("./api-client", async (original) => ({
  ...(await original<typeof import("./api-client")>()),
  apiGet: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn(),
}));

const result = { calcId: "area", calcTitle: "Area", inputs: { w: "2" }, result: "4", unit: "m²" };
const row = (id: string, user = "alpha", timestamp = "2026-12-05T03:00:00Z") =>
  ({ id, user_id: user, expression: "Area", result: "4", timestamp });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { resolve, promise };
}

beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("calculator history store", () => {
  it.each([new TypeError("Offline"), new ClientApiError("Unauthorized", 401), new ClientApiError("Server error", 500)])(
    "does not present a failed GET as empty history (%s), then allows a read-only retry",
    async (error) => {
      const store = createHistoryStore("account:alpha");
      vi.mocked(apiGet).mockRejectedValueOnce(error).mockResolvedValueOnce([]);
      const loading = store.reload();
      expect(store.getSnapshot()).toMatchObject({ source: "account", loadStatus: "loading", history: [] });
      await loading;
      expect(store.getSnapshot()).toMatchObject({ loadStatus: "error", canChange: false });
      await store.reload();
      expect(store.getSnapshot()).toMatchObject({ loadStatus: "ready", history: [], canChange: true });
      expect(apiPost).not.toHaveBeenCalled();
    }
  );

  it("aborts a slow read at the history deadline and allows retry", async () => {
    vi.useFakeTimers();
    vi.mocked(apiGet).mockImplementationOnce((_url, options) =>
      new Promise((_resolve, reject) => options?.signal?.addEventListener("abort", () => reject(new Error("Timed out"))))
    ).mockResolvedValueOnce([row("1")]);
    const store = createHistoryStore("account:alpha");
    const loading = store.reload();
    await vi.advanceTimersByTimeAsync(11_999);
    expect(store.getSnapshot().loadStatus).toBe("loading");
    await vi.advanceTimersByTimeAsync(1);
    await loading;
    expect(store.getSnapshot().loadStatus).toBe("error");
    await store.reload();
    expect(store.getSnapshot().history.map((entry) => entry.id)).toEqual(["1"]);
  });

  it("keeps an unacknowledged result restorable without posting it twice or deleting a fake id", async () => {
    const store = createHistoryStore("account:alpha");
    vi.mocked(apiPost).mockRejectedValueOnce(new TypeError("response lost"));
    const saving = store.add(result);
    const optimistic = store.getSnapshot().history[0];
    expect(optimistic).toMatchObject({ ...result, saveStatus: "pending" });
    await store.deleteItem(optimistic.id);
    await saving;
    vi.mocked(apiGet).mockResolvedValueOnce([row("possibly committed")]);
    await store.reload();
    expect(store.getSnapshot().history).toContainEqual({ ...optimistic, saveStatus: "unconfirmed" });
    await store.deleteItem(optimistic.id);
    expect(store.getSnapshot().history.map((entry) => entry.id)).toEqual(["possibly committed"]);
    expect(apiPost).toHaveBeenCalledTimes(1);
    expect(apiDelete).not.toHaveBeenCalled();
  });

  it.each([false, true])("merges a confirmed save into an overlapping GET without a duplicate (included=%s)", async (included) => {
    const store = createHistoryStore("account:alpha");
    const read = deferred<unknown>();
    const saved = row("confirmed", "alpha", "2026-12-05T03:10:00Z");
    vi.mocked(apiGet).mockReturnValueOnce(read.promise);
    vi.mocked(apiPost).mockResolvedValueOnce(saved);
    const loading = store.reload();
    await store.add(result);
    read.resolve(included ? [saved, row("old")] : [row("old")]);
    await loading;
    expect(store.getSnapshot().history.map((entry) => entry.id)).toEqual(["confirmed", "old"]);
    expect(store.getSnapshot().history.every((entry) => !entry.saveStatus)).toBe(true);
  });

  it("keeps records visible until delete or clear is acknowledged, with a reload path on failure", async () => {
    const store = createHistoryStore("account:alpha");
    vi.mocked(apiGet).mockResolvedValue([row("one"), row("two")]);
    await store.reload();
    const deletion = deferred<unknown>();
    vi.mocked(apiDelete).mockReturnValueOnce(deletion.promise).mockRejectedValueOnce(new Error("Clear failed"));
    const deleting = store.deleteItem("one");
    expect(store.getSnapshot().history).toHaveLength(2);
    expect(store.getSnapshot().canChange).toBe(false);
    deletion.resolve({ deleted: true });
    await deleting;
    expect(store.getSnapshot().history.map((entry) => entry.id)).toEqual(["two"]);
    await store.clearAll();
    expect(store.getSnapshot()).toMatchObject({ changeError: "clear", canChange: false, history: [{ id: "two" }] });
    vi.mocked(apiGet).mockResolvedValueOnce([]);
    await store.reload();
    expect(store.getSnapshot()).toMatchObject({ changeError: null, canChange: true, history: [] });
  });

  it("keeps a row after a failed delete until a successful account read confirms its removal", async () => {
    const store = createHistoryStore("account:alpha");
    vi.mocked(apiGet).mockResolvedValueOnce([row("one")]).mockResolvedValueOnce([]);
    vi.mocked(apiDelete).mockRejectedValueOnce(new Error("Acknowledgement lost"));
    await store.reload();
    await store.deleteItem("one");
    expect(store.getSnapshot()).toMatchObject({ changeError: "delete", canChange: false, history: [{ id: "one" }] });
    await store.deleteItem("one");
    expect(apiDelete).toHaveBeenCalledTimes(1);
    await store.reload();
    expect(store.getSnapshot()).toMatchObject({ changeError: null, loadStatus: "ready", history: [] });
  });

  it("preserves a calculation made during a clear as an unconfirmed local result", async () => {
    const store = createHistoryStore("account:alpha");
    vi.mocked(apiGet).mockResolvedValue([row("old")]);
    await store.reload();
    const clear = deferred<unknown>();
    vi.mocked(apiDelete).mockReturnValueOnce(clear.promise);
    const clearing = store.clearAll();
    await store.add(result);
    clear.resolve({ cleared: true });
    await clearing;
    expect(store.getSnapshot().history).toMatchObject([{ ...result, saveStatus: "unconfirmed" }]);
    expect(apiPost).not.toHaveBeenCalled();
  });

  it("isolates old requests, rejects mismatched identity data and only writes tab results to storage", async () => {
    const storage = { getItem: vi.fn(() => "[]"), setItem: vi.fn() };
    vi.stubGlobal("sessionStorage", storage);
    const alpha = createHistoryStore("account:alpha");
    const beta = createHistoryStore("account:beta");
    const tab = createHistoryStore("tab");
    const slow = deferred<unknown>();
    vi.mocked(apiGet).mockReturnValueOnce(slow.promise).mockResolvedValueOnce([row("unexpected", "alpha")]);
    const alphaRead = alpha.reload();
    await beta.reload();
    expect(beta.getSnapshot()).toMatchObject({ loadStatus: "error", history: [] });
    await tab.add(result);
    slow.resolve([row("alpha only")]);
    await alphaRead;
    expect(alpha.getSnapshot().history.map((entry) => entry.id)).toEqual(["alpha only"]);
    expect(beta.getSnapshot().history).toEqual([]);
    expect(tab.getSnapshot().history).toMatchObject([result]);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(storage.setItem.mock.calls[0][1]).not.toContain("alpha only");
  });

  it("reports blocked tab storage without losing the current calculation", async () => {
    const blocked = vi.fn(() => { throw new Error("Storage disabled"); });
    vi.stubGlobal("sessionStorage", { getItem: blocked, setItem: blocked });
    const tab = createHistoryStore("tab");
    await tab.reload();
    expect(tab.getSnapshot()).toMatchObject({ source: "tab", loadStatus: "error" });
    await tab.add(result);
    expect(tab.getSnapshot()).toMatchObject({ changeError: "tab", history: [result] });
    expect(apiPost).not.toHaveBeenCalled();
  });
  it("reads multi-result entries from new payloads and keeps legacy single-result rows working", async () => {
    const multiPayload = encodeHistoryPayload({
      calcId: "trig_sin",
      calcTitle: "Trigonometry",
      inputs: { deg: "30" },
      result: "0.5",
      unit: "",
      results: [
        { key: "sin", label: "sin θ", value: "0.5", unit: "" },
        { key: "cos", label: "cos θ", value: "0.866025", unit: "" },
      ],
    });
    vi.mocked(apiGet).mockResolvedValueOnce([
      { id: "multi", user_id: "alpha", expression: multiPayload, result: "0.5", timestamp: "2026-12-05T03:00:00Z" },
      row("legacy"),
    ]);
    const store = createHistoryStore("account:alpha");
    await store.reload();
    const [newest, oldest] = store.getSnapshot().history;
    expect(newest).toMatchObject({ id: "multi", calcId: "trig_sin", result: "0.5" });
    expect(newest.results).toEqual([
      { key: "sin", label: "sin θ", value: "0.5", unit: "" },
      { key: "cos", label: "cos θ", value: "0.866025", unit: "" },
    ]);
    expect(oldest).toMatchObject({ id: "legacy", calcTitle: "Area", result: "4" });
    expect(oldest.results).toBeUndefined();
  });
});
