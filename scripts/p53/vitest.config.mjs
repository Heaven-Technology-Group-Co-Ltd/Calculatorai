import base from "../p50/vitest.config.mjs";

const config = { ...base, test: { ...base.test, testTimeout: 180000 } };
export default config;
