import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { fake } from "./test/account-fake.ts";
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.toml" },
      miniflare: {
        bindings: {
          APP_ORIGIN: "http://127.0.0.1:8787",
          PREVIEW_ORIGIN: "http://localhost:8787",
          ACCOUNT_ORIGIN: "https://account.test",
          ACCOUNT_TOKEN: "test-product-token",
        },
        // The stand-in for the account Worker replaces the service binding.
        serviceBindings: { ACCOUNT: fake },
      },
    }),
  ],
  // A long test takes about 3 seconds. The limit leaves room for a busy
  // computer.
  test: { include: ["test/*.workers.test.ts"], testTimeout: 20000 },
});
