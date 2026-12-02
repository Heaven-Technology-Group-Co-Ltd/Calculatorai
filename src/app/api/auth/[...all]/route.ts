import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

/**
 * better-auth owns every path under /api/auth that is not claimed by a static
 * route: /api/auth/register, /forgot-password, /reset-password, /verify, and
 * /admin-check keep their own handlers because Next matches static segments
 * before this catch-all.
 */
export const { GET, POST, PATCH, PUT, DELETE } = toNextJsHandler(auth);
