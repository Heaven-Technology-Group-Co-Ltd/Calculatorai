import { betterAuth } from "better-auth";
import { admin, customSession } from "better-auth/plugins";
import { dash } from "@better-auth/infra";
import bcrypt from "bcryptjs";
import { supabaseAuthAdapter } from "./auth-adapter";
import { credentialSignInGuard } from "./auth-credentials-guard";
import { customSessionPayload, sessionFields } from "./auth-config";
import { getSessionCookieName } from "./session-cookie";

const isProd = process.env.NODE_ENV === "production";

const SESSION_TTL_SECONDS = 60 * 60;

export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  trustedOrigins: [
    "https://calculatorai.click",
    "https://www.calculatorai.click",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
  ],
  secret: process.env.BETTER_AUTH_SECRET ?? process.env.NEXTAUTH_SECRET,
  basePath: "/api/auth",
  database: supabaseAuthAdapter(),
  emailAndPassword: {
    enabled: true,
    password: {
      hash: (password) => bcrypt.hash(password, 12),
      verify: ({ hash, password }) => bcrypt.compare(password, hash),
    },
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    },
  },
  session: {
    expiresIn: SESSION_TTL_SECONDS,
    updateAge: SESSION_TTL_SECONDS,
    storeSessionInDatabase: true,
    cookieCache: { enabled: false },
    modelName: "ba_sessions",
    fields: sessionFields,
  },
  user: { modelName: "users" },
  account: { modelName: "accounts", storeStateStrategy: "cookie" },
  verification: { modelName: "verification_tokens" },
  hooks: {
    before: async (context) => {
      const { path, body, headers } = context as unknown as {
        path: string;
        body: unknown;
        headers: HeadersInit | undefined;
      };
      return credentialSignInGuard({
        path,
        body: body as { email?: unknown; password?: unknown } | undefined,
        headers: new Headers(headers),
      });
    },
  },
  advanced: {
    cookies: {
      session_token: {
        name: getSessionCookieName(),
        attributes: { httpOnly: true, secure: isProd, sameSite: "lax", path: "/" },
      },
    },
  },
  plugins: [
    admin({ defaultRole: "user", impersonationSessionDuration: 15 * 60 }),
    // isAdmin derives from users.is_admin, the app-facing source of truth the
    // sync trigger mirrors into the plugin's role column.
    customSession(customSessionPayload),
    // Ownership verification for the Better Auth dashboard. The plugin reads
    // BETTER_AUTH_API_KEY from the environment.
    dash(),
  ],
});
