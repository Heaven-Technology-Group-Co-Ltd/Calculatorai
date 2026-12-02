/**
 * The one place that answers "which cookie name holds the session?".
 * NODE_ENV is the same fact better-auth uses to name the cookie it sets
 * (advanced.cookies.session_token), so a gate reading it cannot disagree.
 * The legacy `next-auth.session-token` name is kept verbatim on purpose:
 * existing browsers keep their cookie across the auth migration.
 */
export function getSessionCookieName(): string {
  return process.env.NODE_ENV === "production"
    ? "__Secure-next-auth.session-token"
    : "next-auth.session-token";
}

export function getAdminBackupCookieName(): string {
  return process.env.NODE_ENV === "production"
    ? "__Secure-calc.admin-backup"
    : "calc.admin-backup";
}
