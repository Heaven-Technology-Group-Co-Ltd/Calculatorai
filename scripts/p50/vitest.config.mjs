import base from "../../vitest.config.mjs";
const config = {
  resolve: base.resolve,
  test: { environment: "node", include: ["scripts/p50/tests/profile.test.mjs"], testTimeout: 90000 },
};
export default config;
