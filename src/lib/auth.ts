import { betterAuth } from "better-auth";
import { admin, customSession } from "better-auth/plugins";
import bcrypt from "bcryptjs";
import { APIError } from "better-auth/api";
import { supabaseAuthAdapter } from "./auth-adapter";
import { credentialSignInGuard } from "./auth-credentials-guard";
import { getSessionCookieName } from "./session-cookie";
import { getSupabaseAdmin } from "./supabase-client";

const isProd = process.env.NODE_ENV === "production";

const SESSION_TTL_SECONDS = 60 * 60;

const sessionFields = {
  userId: "user_id",
  expiresAt: "expires_at",
  ipAddress: "ip_address",
  userAgent: "user_agent",
  impersonatedBy: "impersonated_by",
};

export const auth = betterAuth({
  baseURL: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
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
  account: { modelName: "accounts" },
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
    customSession(async ({ user, session }) => {
      const { data: account } = await getSupabaseAdmin()
        .from("users")
        .select("is_admin, plan")
        .eq("id", user.id)
        .single();
      return {
        user: {
          ...user,
          isAdmin: account?.is_admin === true,
          plan: account?.plan ?? undefined,
          impersonatedBy: (session as { impersonatedBy?: string | null }).impersonatedBy ?? undefined,
        },
        session,
      };
    }),
  ],
});
