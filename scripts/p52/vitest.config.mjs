import base from "../../vitest.config.mjs";

const config = {
  resolve: base.resolve,
  test: {environment:"node",include:["scripts/p52/tests/benchmark.test.mjs"],testTimeout:180000},
};
export default config;
