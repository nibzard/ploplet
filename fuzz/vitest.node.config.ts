// ABOUTME: Vitest config for the fuzzers that run in Node. The seed and the
// ABOUTME: count come from FUZZ_SEED and FUZZ_COUNT, so a run repeats.
import { defineConfig } from "vitest/config";

const num = (name: string, fallback: number) =>
  Number(process.env[name]) || fallback;

export default defineConfig({
  define: {
    __FUZZ__: JSON.stringify({
      seed: num("FUZZ_SEED", 1),
      count: num("FUZZ_COUNT", 2000),
    }),
  },
  test: { include: ["fuzz/*.node.ts"], testTimeout: 600000 },
});
