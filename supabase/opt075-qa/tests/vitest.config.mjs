import base from "../../../vitest.config.mjs";

const config = {
  resolve: base.resolve,
  envDir: false,
  test: { environment: "node", include: ["supabase/opt075-qa/tests/weekly.test.mjs", "supabase/opt075-qa/tests/payment.test.mjs"] },
};

export default config;
