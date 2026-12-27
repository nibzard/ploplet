// ABOUTME: Tests the Content-Type answer of a stored file for names that are
// ABOUTME: also property names of Object.prototype, and for the usual types.
import { expect, test } from "vitest";
import { injectHtmlTheme, readerPage, serve } from "../src/core/preview";

const text = "body{}";
// One stored file for each answer, because a body stream is read one time.
const stored = () => ({
  body: new Response(text).body!,
  size: text.length,
  text: async () => text,
});

test("a file name that is a property of Object.prototype is plain text", async () => {
  for (const path of [
    "constructor",
    "__proto__",
    "hasOwnProperty",
    "toString",
    "valueOf",
    "__defineGetter__",
    "__lookupSetter__",
    "a.constructor",
    "CONSTRUCTOR",
    "ToString",
    "__PROTO__",
  ]) {
    const res = await serve(
      stored(),
      path,
      "https://p.example",
      "https://app.example",
      null,
    );
    expect(res.status, path).toBe(200);
    expect(await res.text(), path).toBe(text);
    expect(
      res.headers.get("Content-Type"),
      path,
    ).toBe("text/plain;charset=utf-8");
  }
});

test("a known type keeps its media type on the raw path and in the frame", async () => {
  const types = {
    "a.js": "text/javascript",
    "a.css": "text/css",
    "a.json": "application/json",
    "a.md": "text/plain",
    "a.markdown": "text/plain",
    a: "text/plain",
    "a.html": "text/html",
  };
  for (const [path, type] of Object.entries(types)) {
    const direct = await serve(
      stored(),
      path,
      "https://p.example",
      "https://app.example",
      null,
    );
    // A direct request for the page itself gets no answer by design.
    expect(direct.status, path).toBe(type === "text/html" ? 404 : 200);
    if (type === "text/html") continue;
    expect(direct.headers.get("Content-Type"), path).toBe(
      type + ";charset=utf-8",
    );
    expect(await direct.text(), path).toBe(text);
  }
  const frame = await serve(
    stored(),
    "a.js",
    "https://p.example",
    "https://app.example",
    "iframe",
  );
  // In the frame, a script also shows as the reader page.
  expect(frame.status).toBe(200);
  expect(frame.headers.get("Content-Type")).toBe("text/html;charset=utf-8");
  expect(await frame.text()).toContain("<pre class=\"raw\">body{}</pre>");
  const page = await serve(
    stored(),
    "index.html",
    "https://p.example",
    "https://app.example",
    "iframe",
  );
  expect(page.status).toBe(200);
  expect(page.headers.get("Content-Type")).toBe("text/html;charset=utf-8");
  const pageHtml = await page.text();
  expect(pageHtml.startsWith(text)).toBe(true);
  expect(pageHtml).toContain('id="letware-theme-css"');
  expect(pageHtml).toContain('id="letware-theme-js"');
  const read = await serve(
    stored(),
    "a.txt",
    "https://p.example",
    "https://app.example",
    "iframe",
  );
  // Text that is not HTML shows as the reader page.
  expect(read.headers.get("Content-Type")).toBe("text/html;charset=utf-8");
  expect(await read.text()).toContain("<pre class=\"raw\">body{}</pre>");
});

test("reader pages and HTML iframe responses include theme synchronization", () => {
  const mdHtml = readerPage("# Hello", "md", "#C8361B");
  expect(mdHtml).toContain("color-scheme:dark");
  expect(mdHtml).toContain("light-dark(");
  expect(mdHtml).toContain("letware:theme");
  expect(mdHtml).toContain("letware:theme-request");

  const withHead = injectHtmlTheme("<!doctype html><html><head><title>A</title></head><body><p>Hi</p></body></html>");
  expect(withHead).toMatch(/<title>A<\/title><style id="letware-theme-css">[\s\S]*<\/script><\/head><body>/);

  const withBodyOnly = injectHtmlTheme("<html><body><p>Hi</p></body></html>");
  expect(withBodyOnly).toMatch(/<p>Hi<\/p><style id="letware-theme-css">[\s\S]*<\/script><\/body>/);

  const fragment = injectHtmlTheme("<h1>Hi</h1>");
  expect(fragment.startsWith("<h1>Hi</h1>")).toBe(true);
  expect(fragment).toContain("data-letware-invert");
  expect(fragment).toContain("data-no-invert");
});
