import { AsyncLocalStorage } from "node:async_hooks";

const identityOnly = new AsyncLocalStorage<true>();

export function withAdminIdentity<T>(readSession: () => Promise<T>): Promise<T> {
  return identityOnly.run(true, readSession);
}

export function isAdminIdentityRead(): boolean {
  return identityOnly.getStore() === true;
}
