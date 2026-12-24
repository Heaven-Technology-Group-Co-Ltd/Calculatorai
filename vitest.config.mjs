import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // Run the report contract harness only through the mandatory isolated CI gate.
    exclude: [...configDefaults.exclude, "src/app/api/analytics/report/route.test.ts"],
  },
});
