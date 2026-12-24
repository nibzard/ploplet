// ABOUTME: Shared helpers for the fuzz harnesses: a request sender that
// ABOUTME: records status, time, body and every console.error of the Worker.
import type { Env } from "../src/index";
import { env as raw, SELF } from "cloudflare:test";
import { vi } from "vitest";
/** The environment of the test, with the bindings that the Worker reads. */
export const env = raw as unknown as Env;
export { SELF };
export const root = "http://127.0.0.1:8787";
export const preview = "http://localhost:8787";
export const logged: string[] = [];
export const json = "application/json";
/** Sends a JSON POST and returns the raw response, for setup calls. */
export const post = (
  path: string,
  body: unknown,
  extra: Record<string, string> = {},
) =>
  send(root + path, {
    method: "POST",
    headers: { "Content-Type": json, ...extra },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
export async function send(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  return SELF.fetch(url, {
    ...init,
    headers: { "CF-Connecting-IP": ip(), ...((init.headers ?? {}) as object) },
  });
}
const byte = () => Math.floor(Math.random() * 256);
/** A fresh network address for each request, so no rate limit stops a run. */
export const ip = () => `${byte()}.${byte()}.${byte()}.${byte()}`;
export const v6 = () =>
  `2001:db8:${byte().toString(16)}:${((Math.random() * 65536) | 0).toString(16)}::${((Math.random() * 65536) | 0).toString(16)}`;
export type Out = {
  status: number;
  body: string;
  ms: number;
  /** The Content-Type of the answer, so a caller can parse the body. */
  type: string;
  errors: string[];
};
export type Sender = (url: string, init: RequestInit) => Promise<Response>;
/** A body of one of these types reads as text without a workerd warning. */
const readable = (type: string) =>
  /^(text\/|application\/(plain|html|json|xml|javascript|css)|message\/|linkset)/i.test(
    type,
  );
export async function hit(
  url: string,
  init: RequestInit = {},
  via: Sender = send,
): Promise<Out> {
  const start = logged.length;
  const t = performance.now();
  let status = 0;
  let body = "";
  let type = "";
  try {
    const res = await via(url, init);
    status = res.status;
    if (status !== 101) {
      // Binary bodies only report their size, so workerd prints no warning.
      type = res.headers.get("Content-Type") ?? "";
      body = readable(type)
        ? await res.text().catch((e) => `<<body error ${e}>>`)
        : `${type} ${(await res.arrayBuffer().catch(() => new ArrayBuffer(0))).byteLength} bytes`;
    }
  } catch (e) {
    status = -1;
    body = `<<threw ${(e as Error)?.stack ?? e}>>`;
  }
  return {
    status,
    body,
    ms: performance.now() - t,
    type,
    errors: logged.slice(start),
  };
}
/**
 * A short identity for one failure, so repeats count and do not print. The
 * status, the first error line and the first frames of the Worker source
 * name a failure; harness frames vary.
 */
export function signature(out: {
  status: number;
  body: string;
  errors: string[];
}) {
  if (out.status < 0) {
    const m = out.body.match(/<<threw ([A-Za-z]*Error: [^\n]{0,90})/);
    return (
      "harness " + (m ? m[1].replace(/\d{3,}/g, "N") : out.body.slice(0, 90))
    );
  }
  const first = out.errors[0] ?? "(no console.error)";
  const msg = first
    .split("\n")[0]
    .replace(/\d{3,}/g, "N")
    .slice(0, 150);
  const frames = [...first.matchAll(/((?:[\w.@-]+\/)*src\/[^):]+)/g)]
    .slice(0, 2)
    .map((m) => m[1].replace(/^.*?(?=src\/)/, ""))
    .join(" < ");
  return `${out.status} | ${msg} | ${frames}`;
}
export const short = (s: string, n = 200) => s.slice(0, n).replace(/\s+/g, " ");
export function line(label: string, out: Out) {
  console.log(
    `${out.status}\t${out.ms.toFixed(0).padStart(6)}ms\t${label}\t${short(out.body)}` +
      (out.errors.length
        ? "\n    ERR " + out.errors.map((e) => short(e, 900)).join("\n    ERR ")
        : ""),
  );
}
export async function migrate() {
  // The full name `import.meta.glob` stays in the code, because the build
  // tool replaces that call when it loads the file.
  const migrations = (
    import.meta as unknown as {
      glob: (pattern: string, options: object) => Record<string, string>;
    }
  ).glob("../migrations/*.sql", {
    query: "?raw",
    import: "default",
    eager: true,
  });
  for (const name of Object.keys(migrations).sort())
    for (const statement of migrations[name].split(";"))
      if (statement.replace(/--.*/g, "").trim())
        await env.DB.prepare(statement).run();
}
/** A vitest spy sees the console.error calls of the Worker code. */
export function captureConsole() {
  return vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    logged.push(
      args
        .map((a) =>
          a instanceof Error
            ? (a.stack ?? a.message)
            : typeof a === "string"
              ? a
              : (() => {
                  try {
                    return JSON.stringify(a);
                  } catch {
                    return String(a);
                  }
                })(),
        )
        .join(" "),
    );
  });
}
export const hex = async (value: string | Uint8Array) => {
  const bytes =
    typeof value === "string" ? new TextEncoder().encode(value) : value;
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
};
export const slugOf = (url: string) => new URL(url).pathname.slice(1);
