type Session = { user?: { id?: string; email?: string | null; name?: string | null; isAdmin?: boolean; impersonatedBy?: string; image?: string | null; role?: string } };

// Desktop build is anonymous: the calculator only needs the session shape to render.
export function useSession(): { data: Session | null; status: "authenticated" | "unauthenticated" | "loading"; update: () => Promise<null> } {
  return { data: null, status: "unauthenticated", update: async () => null };
}

export async function signIn(): Promise<void> {}
export async function signOut(): Promise<void> {}
export function SessionProvider({ children }: { children?: unknown }) { return children as never; }
