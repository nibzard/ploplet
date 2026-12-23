import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.toml" },
      miniflare: {
        bindings: {
          APP_ORIGIN: "http://127.0.0.1:8787",
          PREVIEW_ORIGIN: "http://localhost:8787",
        },
      },
    }),
  ],
  test: { include: ["test/*.workers.test.ts"] },
});
