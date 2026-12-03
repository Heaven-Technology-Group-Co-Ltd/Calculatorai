import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import proxy from "./proxy";
import { checkAdminGate } from "@/lib/admin/admin-gate";

vi.mock("@/lib/admin/admin-gate", () => ({
  checkAdminGate: vi.fn(),
}));

describe("dashboard proxy gate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("allows authenticated admin and skips rate limiting", async () => {
    vi.mocked(checkAdminGate).mockResolvedValue({
      ok: true,
      user: { id: "u1", name: "Admin", email: "admin@example.com", is_admin: true },
    });

    const request = new NextRequest("https://example.com/dashboard");
    const response = await proxy(request);

    expect(checkAdminGate).toHaveBeenCalledWith(request);
    expect(response.status).toBe(200);
  });

  it("redirects unauthenticated dashboard requests to login", async () => {
    vi.mocked(checkAdminGate).mockResolvedValue({
      ok: false,
      failure: { kind: "unauthenticated", status: 401, message: "Authentication required" },
    });

    const response = await proxy(new NextRequest("https://example.com/dashboard"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://example.com/login");
  });

  it("redirects non-admin dashboard requests home", async () => {
    vi.mocked(checkAdminGate).mockResolvedValue({
      ok: false,
      failure: { kind: "forbidden", status: 403, message: "Admin privileges required" },
    });

    const response = await proxy(new NextRequest("https://example.com/dashboard"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://example.com/");
  });

  it("leaves Content-Security-Policy to next.config, not the proxy", async () => {
    vi.mocked(checkAdminGate).mockResolvedValue({
      ok: true,
      user: { id: "u1", name: "Admin", email: "admin@example.com", is_admin: true },
    });

    const response = await proxy(new NextRequest("https://example.com/dashboard"));

    expect(response.headers.get("Content-Security-Policy")).toBeNull();
  });

  it("returns 503 when admin gate dependencies are unavailable", async () => {
    vi.mocked(checkAdminGate).mockResolvedValue({
      ok: false,
      failure: {
        kind: "unavailable",
        status: 503,
        message: "Service temporarily unavailable. Please try again shortly.",
      },
    });

    const response = await proxy(new NextRequest("https://example.com/dashboard"));
    expect(response.status).toBe(503);
  });
});

describe("CORS and CSRF proxy hardening", () => {
  const tauriOrigins = [
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
  ];

  it.each(tauriOrigins)(
    "does not grant CORS headers to Tauri origin %s on cross-origin requests",
    async (origin) => {
      const request = new NextRequest("https://example.com/api/history", {
        method: "GET",
        headers: { origin },
      });

      const response = await proxy(request);

      expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
      expect(response.headers.get("Access-Control-Allow-Methods")).toBeNull();
      expect(response.headers.get("Access-Control-Allow-Headers")).toBeNull();
    }
  );

  it.each([
    { path: "/", origin: "http://tauri.localhost" },
    { path: "/api/history", origin: "https://tauri.localhost" },
    { path: "/api/auth/get-session", origin: "tauri://localhost" },
  ])(
    "forwards OPTIONS $path from $origin instead of short-circuiting with 204",
    async ({ path, origin }) => {
      const request = new NextRequest(`https://example.com${path}`, {
        method: "OPTIONS",
        headers: { origin },
      });

      const response = await proxy(request);

      expect(response.status).toBe(200);
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    }
  );

  it("allows same-origin admin mutating requests through CSRF origin check", async () => {
    const request = new NextRequest("https://example.com/api/users", {
      method: "POST",
      headers: {
        origin: "https://example.com",
        host: "example.com",
      },
    });

    const response = await proxy(request);

    expect(response.status).toBe(200);
  });

  it.each([
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "https://evil.example",
  ])(
    "rejects cross-origin admin mutating requests from %s with 403",
    async (origin) => {
      const request = new NextRequest("https://example.com/api/users", {
        method: "POST",
        headers: {
          origin,
          host: "example.com",
        },
      });

      const response = await proxy(request);

      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({
        success: false,
        error: "CSRF validation failed",
      });
    }
  );
});
