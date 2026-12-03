import { auth } from "./auth";

export type AppSession = {
  createdAt: Date;
  user: {
    id: string;
    name: string | null;
    email: string;
    impersonatedBy?: string;
    isAdmin: boolean;
    plan?: string;
    isBanned: boolean;
  };
} | null;

type RawSession = Awaited<ReturnType<typeof auth.api.getSession>>;

function toHeaders(source: HeadersInit): Headers {
  return new Headers(source);
}

function toAppSession(session: RawSession): AppSession {
  if (!session?.user) return null;
  const rawCreatedAt = session.session?.createdAt;
  const createdAt = rawCreatedAt instanceof Date
    ? rawCreatedAt
    : typeof rawCreatedAt === "string" ? new Date(rawCreatedAt) : null;
  if (!createdAt || !Number.isFinite(createdAt.getTime())) return null;
  const user = session.user as typeof session.user & {
    id: string;
    name?: string | null;
    email?: string;
    isAdmin?: boolean;
    plan?: string;
    impersonatedBy?: string;
    banned?: boolean | null;
  };
  return {
    createdAt,
    user: {
      id: user.id,
      name: user.name ?? null,
      email: user.email ?? "",
      impersonatedBy: user.impersonatedBy,
      isAdmin: user.isAdmin === true,
      plan: user.plan,
      isBanned: user.banned === true,
    },
  };
}

export async function getSessionFromRequest(request: Request): Promise<AppSession> {
  const session = await auth.api.getSession({ headers: toHeaders(request.headers) });
  return toAppSession(session as RawSession);
}

export async function getSessionFromCookies(cookieHeader: string | null): Promise<AppSession> {
  if (!cookieHeader) return null;
  const session = await auth.api.getSession({ headers: toHeaders({ cookie: cookieHeader }) });
  return toAppSession(session as RawSession);
}
