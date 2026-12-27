// ABOUTME: Runs the script of the viewer page against a small stand-in for the DOM.
// ABOUTME: Checks that a reader that runs scripts keeps the text of the Plop.
import { expect, test, vi } from "vitest";
import type { Env } from "../src/index";
import type { Asset } from "../src/core/r2";
import { viewer } from "../src/handlers/viewer";

const app = "https://app.test";
const src = "https://preview.test/v/a-b-c-d/1/index.html";
const env = { APP_ORIGIN: app, PREVIEW_ORIGIN: "https://preview.test" } as Env;

type Parts = Record<PropertyKey, unknown>;

/** A stand-in that accepts each call and property. It keeps what is set. */
const element = (own: Parts = {}): Parts =>
  new Proxy(Object.assign(() => {}, own) as unknown as Parts, {
    get: (target, key) =>
      key === Symbol.toPrimitive
        ? () => ""
        : Object.hasOwn(target, key) && key !== "name" && key !== "length"
          ? target[key]
          : element(),
    apply: () => element(),
  });

/** Serves the page, runs its last script, and returns the parts to check. */
async function open() {
  const html = await viewer(env, {
    title: "T",
    path: "/a-b-c-d",
    src,
    version: 1,
    expires: Date.now() + 3600_000,
    entry: "index.html",
    assets: [{ path: "index.html", digest: "d1" }] as Asset[],
    list: [{ url: src + "?download=1", about: "text/plain, 9 bytes" }],
    read: { text: "7.27 MB", truncated: false },
  }).text();
  const script = [...html.matchAll(/<script[^>]*>([^]*?)<\/script>/g)]
    .map((match) => match[1])
    .find((code) => code.includes("/live"))!;
  const article = element({ inert: false, remove: vi.fn() });
  const parts: Record<string, Parts> = {
    article,
    iframe: element({ src }),
    "#files": element({ value: "index.html", options: [1] }),
  };
  const sockets: { onopen?: () => void }[] = [];
  const answer = { version: 1, digest: "d1" };
  const fetched = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      title: "T",
      entry: "index.html",
      version: answer.version,
      expires_at: new Date(0).toISOString(),
      src: src.replace("/1/", `/${answer.version}/`),
      files: [{ path: "index.html", digest: answer.digest }],
    }),
  }));
  const globals = {
    window: {},
    document: element({
      querySelector: (selector: string) => (parts[selector] ??= element()),
      querySelectorAll: () => [],
    }),
    navigator: {},
    location: { href: app + "/a-b-c-d", origin: app, pathname: "/a-b-c-d" },
    matchMedia: () => ({ matches: true }),
    addEventListener: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    fetch: fetched,
    Option: class {},
    WebSocket: class {
      constructor() {
        sockets.push(this);
      }
    },
  };
  new Function(...Object.keys(globals), script)(...Object.values(globals));
  return { html, article, socket: sockets[0], answer, fetched };
}

test("a reader that runs scripts keeps the text behind the preview", async () => {
  const { html, article, socket, fetched } = await open();
  expect(html).toContain("<pre>7.27 MB</pre>");
  // Inert text stays in the page. Focus and screen readers skip it.
  expect(article.inert).toBe(true);
  socket.onopen!();
  await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
  await new Promise((done) => setImmediate(done));
  expect(article.remove).not.toHaveBeenCalled();
});

test("the text of an old version leaves the page", async () => {
  const { article, socket, answer } = await open();
  answer.version = 2;
  socket.onopen!();
  await vi.waitFor(() => expect(article.remove).toHaveBeenCalledOnce());
});
