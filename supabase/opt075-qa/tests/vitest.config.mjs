import base from "../../../vitest.config.mjs";

const config = {
  resolve: base.resolve,
  test: { environment: "node", include: ["supabase/opt075-qa/tests/weekly.test.mjs"] },
};

export default config;
