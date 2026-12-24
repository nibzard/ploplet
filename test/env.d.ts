// ABOUTME: Gives the test runtime the bindings of this Worker, so that the
// ABOUTME: type check also covers the Worker tests.
/// <reference types="@cloudflare/vitest-plugin/types" />
/// <reference types="vite/client" />
import type { Env as WorkerEnv } from "../src/index";

declare global {
  namespace Cloudflare {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- A merge of interfaces needs no member here.
    interface Env extends WorkerEnv {}
  }
}
