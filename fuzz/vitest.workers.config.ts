// ABOUTME: Runs the fuzz harnesses in workerd with the bindings of the test
// ABOUTME: suite. FUZZ_* of the shell set the seed, the count and the trace.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
const fuzz = {
  seed: Number(process.env.FUZZ_SEED ?? 1) >>> 0,
  count: Number(process.env.FUZZ_COUNT ?? 5000),
  only: process.env.FUZZ_ONLY ? Number(process.env.FUZZ_ONLY) : -1,
  prod: Number(process.env.FUZZ_PROD ?? 0.3),
  trace: Boolean(process.env.FUZZ_TRACE),
};
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.toml" } })],
  define: { __FUZZ__: JSON.stringify(fuzz) },
  test: {
    include: ["fuzz/**/*.workers.ts"],
    testTimeout: 3600000,
    hookTimeout: 600000,
    fileParallelism: false,
  },
});
