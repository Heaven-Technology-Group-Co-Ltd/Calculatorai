"use client";

import { createAuthClient } from "better-auth/react";
import { adminClient, customSessionClient } from "better-auth/client/plugins";
import type { auth } from "./auth";

/**
 * Session user as the UI consumes it. `isAdmin`, `plan`, and `impersonatedBy`
 * are added server-side by the customSession plugin.
 */
export type ClientSessionUser = {
  id: string;
  name: string | null;
  email: string;
  image?: string | null;
  isAdmin?: boolean;
  plan?: string;
  impersonatedBy?: string;
};

export type ClientSessionData = {
  user: ClientSessionUser;
  session: { expiresAt: Date };
} | null;

export const authClient = createAuthClient({
  plugins: [adminClient(), customSessionClient<typeof auth>()],
});

export const useAppSession = () => authClient.useSession();
