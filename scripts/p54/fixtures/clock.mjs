import { AsyncLocalStorage } from "node:async_hooks";

export const scope = new AsyncLocalStorage();
export class Frozen extends Date {
  constructor(...args) { super(...(args.length ? args : [Frozen.now()])); }
  static now() { return Date.parse("2026-03-10T00:00:00Z"); }
}

export function delivery(url, options) {
  if (url !== "https://discord.com/api/webhooks/123/fixture") throw new Error("Unexpected delivery");
  return scope.getStore().query(url, options);
}
