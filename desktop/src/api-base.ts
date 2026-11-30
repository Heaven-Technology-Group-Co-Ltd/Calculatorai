// Single seam for the production API origin. Set VITE_API_BASE in .env at build time.
export const API_BASE = (import.meta.env.VITE_API_BASE ?? "").replace(/\/+$/, "");
