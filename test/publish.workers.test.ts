import links from "../migrations/0002_links.sql?raw";
import uploads from "../migrations/0003_uploads.sql?raw";
import { env, SELF } from "cloudflare:test";
import { beforeAll, test, expect } from "vitest";
import sql from "../migrations/0001_publish.sql?raw";
const root = "http://127.0.0.1:8787";
const preview = "http://localhost:8787";
const post = (input: unknown, path = "/v1/publish") =>
  SELF.fetch(root + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
const files = { "index.html": "<h1>Hi</h1>", "a.css": "p{color:red}" };
beforeAll(async () => {
  for (const statement of (sql + links + uploads)
    .split(";")
    .filter((s: string) => s.trim()))
    await env.DB.prepare(statement).run();
});
test("private retries, version checks, stable viewer and immutable assets", async () => {
  const input = {
    files,
    title: "Joe & Ali — 東京",
    retry_key: crypto.randomUUID(),
  };
  const first = await (await post(input)).json();
  expect(first.status).toBe("ready");
  expect(await (await post(input)).json()).toEqual(first);
  expect((await post({ ...input, title: "changed" })).status).toBe(409);
  const html = await (await SELF.fetch(first.url)).text();
  expect(html).toContain('sandbox="allow-scripts"');
  expect(html).toContain("Joe &amp; Ali");
  expect(html).not.toContain(first.write_token);
  const slug = new URL(first.url).pathname.slice(1);
  expect(slug).toMatch(/^[a-z]{5,6}-[A-Za-z0-9_-]{22}$/);
  expect(html).toContain(first.url + ".md");
  const link = preview + "/v/" + slug + "/1/index.html";
  expect((await SELF.fetch(link)).status).toBe(404);
  for (const bad of [
    "/p/" + first.id,
    "/" + slug.split("-")[0],
    "/" + slug.slice(0, -1) + "x",
  ]) {
    for (const suffix of ["", ".md", ".json", "/live"])
      expect((await SELF.fetch(root + bad + suffix)).status).toBe(404);
  }
  expect(
    (
      await SELF.fetch(link.replace(slug, first.id), {
        headers: { "Sec-Fetch-Dest": "iframe" },
      })
    ).status,
  ).toBe(404);
  const update = {
    id: first.id,
    write_token: first.write_token,
    expected_version: 1,
    files: { "index.html": "New" },
  };
  expect((await post({ ...update, write_token: "invalid" })).status).toBe(404);
  expect(await (await post(update)).json()).toMatchObject({
    version: 2,
    url: first.url,
  });
  expect((await post(update)).status).toBe(409);
  const frame = await SELF.fetch(link, {
    headers: { "Sec-Fetch-Dest": "iframe" },
  });
  expect(frame.headers.get("Content-Security-Policy")).toContain(
    "sandbox allow-scripts",
  );
  expect(await frame.text()).toBe(files["index.html"]);
  expect(await (await SELF.fetch(first.url + ".md")).text()).toContain("New");
  await env.DB.prepare("UPDATE plops SET expires=0").run();
  for (const url of [
    first.url,
    first.url + ".json",
    first.url + ".md",
    link.replace("index.html", "a.css"),
  ])
    expect((await SELF.fetch(url)).status).toBe(404);
});
test("validates paths, entries, byte limits and origins", async () => {
  for (const files of [{ "../a": "a" }, { a: "a", b: "b" }, { é: "a", é: "b" }])
    expect((await post({ files })).status).toBe(400);
  expect((await post({ files: { a: "é".repeat(15360) } })).status).toBe(200);
  expect((await post({ files: { a: "é".repeat(15361) } })).status).toBe(413);
  expect((await SELF.fetch(preview + "/health")).status).toBe(404);
  expect((await SELF.fetch(root + "/v/test/1/test")).status).toBe(404);
});
test("discovery and tool calls use the same publisher", async () => {
  const md = await SELF.fetch(root, { headers: { Accept: "text/markdown" } });
  expect(await md.text()).toContain("/v1/publish");
  const call = async (name: string, args: object) => {
    const result = await (
      await post(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        },
        "/mcp",
      )
    ).json();
    return JSON.parse(result.result.content[0].text);
  };
  const created = await call("ploplet_publish", { files });
  expect(await call("ploplet_status", { id: created.id })).toMatchObject({
    status: "ready",
    version: 1,
  });
});

test("local discovery works through forwarded ports without redirects", async () => {
  for (const host of [
    preview,
    root,
    "http://localhost:51767",
    "http://127.0.0.1:51767",
  ]) {
    for (const path of ["/", "/SKILL.md"]) {
      const res = await SELF.fetch(host + path, {
        redirect: "manual",
        headers: { Accept: "text/html" },
      });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(
        root + (path === "/" ? "/SKILL.md" : "/v1/publish"),
      );
    }
  }
  expect((await SELF.fetch("http://example.org:51767/")).status).toBe(404);
  expect(
    (await SELF.fetch("http://localhost:51767/v1/publish", { method: "POST" }))
      .status,
  ).toBe(404);
});
test("local viewer redirects without exposing app handlers on the preview origin", async () => {
  const path = "/p/abcd.md?view=1";
  {
    const res = await SELF.fetch(preview + path, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(root + path);
  }
  for (const path of ["/", "/v1/publish", "/mcp"]) {
    const res = await SELF.fetch(preview + path, {
      method: "POST",
      redirect: "manual",
    });
    expect(res.status).toBe(404);
  }
});

test.each([true, false])(
  "viewer formats and live updates (legacy=%s)",
  async (legacy) => {
    const first = await (await post({ files })).json();
    if (legacy) {
      await env.DB.prepare("UPDATE plops SET slug=NULL WHERE id=?")
        .bind(first.id)
        .run();
    }
    const url = legacy ? root + "/p/" + first.id : first.url;
    const redirected = await SELF.fetch(url.replace(root, preview) + ".md", {
      redirect: "manual",
    });
    expect(redirected.headers.get("Location")).toBe(url + ".md");
    expect(await (await SELF.fetch(url)).text()).toContain(url + ".md");
    expect(await (await SELF.fetch(url + ".md")).text()).toContain("Hi");
    const meta = await (await SELF.fetch(url + ".json")).json();
    expect(meta.id).toBe(first.id);
    const frame = await SELF.fetch(meta.src, {
      headers: { "Sec-Fetch-Dest": "iframe" },
    });
    expect(await frame.text()).toBe(files["index.html"]);
    const response = await SELF.fetch(url + "/live", {
      headers: { Origin: root, Upgrade: "websocket" },
    });
    const socket = response.webSocket!;
    socket.accept();
    try {
      const message = new Promise((resolve) =>
        socket.addEventListener("message", (event) => resolve(event.data), {
          once: true,
        }),
      );
      const updated = await (
        await post({
          files,
          id: first.id,
          write_token: first.write_token,
          expected_version: 1,
        })
      ).json();
      expect(updated.url).toBe(url);
      expect(await message).toBe("2");
    } finally {
      socket.close();
    }
  },
);

test("viewer keeps controls outside the frame and downloads pinned bytes", async () => {
  const item = await (await post({ files })).json();
  const html = await (await SELF.fetch(item.url + "?clean=1")).text();
  expect(html).toContain('id="dock" hidden');
  expect(html).not.toContain('class="wrap top"');
  expect(html).not.toContain('class="wrap foot"');
  expect(html).not.toContain("allow-same-origin");
  expect(html).not.toContain("letware_height");
  const { src } = await (await SELF.fetch(item.url + ".json")).json();
  const download = await SELF.fetch(src + "?download=1");
  expect(download.headers.get("Content-Disposition")).toContain("attachment");
  expect(download.headers.get("Content-Type")).toBe("application/octet-stream");
  expect(new TextDecoder().decode(await download.arrayBuffer())).toBe(
    files["index.html"],
  );
});

test("binary previews use the sandbox and the file metadata omits bytes", async () => {
  const base64 = btoa("%PDF-1.7\n");
  const item = await (
    await post({ files: { "report.pdf": { base64 } } })
  ).json();
  const meta = await (await SELF.fetch(item.url + ".json")).json();
  expect(meta.untrusted_content).toContain("application/pdf");
  expect(meta.untrusted_content).not.toContain("%PDF");
  expect((await SELF.fetch(meta.src)).status).toBe(404);
  const pdf = await SELF.fetch(meta.src, {
    headers: { "Sec-Fetch-Dest": "iframe" },
  });
  expect(pdf.headers.get("Content-Security-Policy")).toContain(
    "sandbox allow-scripts",
  );
  expect(await pdf.text()).toContain("pdf.min.mjs");
  expect((await SELF.fetch(root + "/pdf.min.mjs")).status).toBe(404);
  expect((await post({ files: { "bad.png": { base64: "!!!" } } })).status).toBe(
    400,
  );
  expect((await post({ files: { "bad.html": { base64 } } })).status).toBe(400);
});

test("the homepage connects all examples to isolated previews", async () => {
  const html = await (await SELF.fetch(root)).text();
  expect(html).toContain("Copy prompt");
  for (const key of ["rayuka", "kinato", "miyuma"]) {
    const path = "/examples/" + key;
    const redirect = await SELF.fetch(preview + path, { redirect: "manual" });
    expect(redirect.headers.get("Location")).toBe(root + path);
    expect(html).toContain('href="' + path + '"');
    const page = await (await SELF.fetch(root + path)).text();
    expect(page).toContain("Ploplet example");
    const src = page.match(/<iframe[^>]+src="([^"]+)"/)![1];
    expect(src.startsWith(preview + path + "/")).toBe(true);
    const frame = await SELF.fetch(src, {
      headers: { "Sec-Fetch-Dest": "iframe" },
    });
    expect(frame.status).toBe(200);
    expect(frame.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect((await SELF.fetch(root + path + ".md")).status).toBe(200);
  }
});
test("unavailable links show recovery only for HTML and generic cards for unlisted files", async () => {
  const item = await (await post({ files, title: "Private report" })).json();
  const headers = { Accept: "text/html" };
  const page = await (await SELF.fetch(item.url, { headers })).text();
  expect(page).toContain(
    'property="og:title" content="An unlisted Plop · Ploplet"',
  );
  await env.DB.prepare("UPDATE plops SET expires=0").run();
  for (const url of [item.url, root + "/rayuka-AAAAAAAAAAAAAAAAAAAAAA"]) {
    const res = await SELF.fetch(url, { headers });
    expect(res.status).toBe(404);
    const html = await res.text();
    expect(html).toContain("ask the sender");
    expect(html).not.toContain("Private report");
    expect(
      (await SELF.fetch(url + ".json", { headers })).headers.get(
        "Content-Type",
      ),
    ).toContain("application/json");
  }
});

const sha256 = async (bytes: Uint8Array) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");

test("staged uploads commit once, check bytes and serve video ranges", async () => {
  const big = new TextEncoder().encode("<h1>Big</h1>" + "x".repeat(60000));
  const clip = new Uint8Array(4096).map((_, i) => i % 251);
  const input = {
    files: {
      "index.html": { sha256: await sha256(big), size: big.length },
      "clip.mp4": { sha256: await sha256(clip), size: clip.length },
      "a.css": "p{color:red}",
    },
    retry_key: crypto.randomUUID(),
  };
  expect(
    (await post({ files: { "big.html": "x".repeat(40000) } })).status,
  ).toBe(413);
  const pending = await post(input);
  expect(pending.status).toBe(202);
  const plan = await pending.json();
  expect(plan.status).toBe("pending");
  expect(plan.url).toBeUndefined();
  expect(plan.uploads.map((u: { path: string }) => u.path).sort()).toEqual([
    "clip.mp4",
    "index.html",
  ]);
  const again = await (await post(input)).json();
  expect(again.uploads).toEqual(plan.uploads);
  const target = (path: string) =>
    plan.uploads.find((u: { path: string }) => u.path === path).url;
  const put = (url: string, body: Uint8Array) =>
    SELF.fetch(url, { method: "PUT", body });
  expect((await put(target("index.html"), clip)).status).toBe(400);
  const wrong = new Uint8Array(big);
  wrong[0] = 0;
  expect((await put(target("index.html"), wrong)).status).toBe(400);
  expect((await put(target("index.html"), big)).status).toBe(200);
  const partial = await (await post(input)).json();
  expect(partial.uploads.map((u: { path: string }) => u.path)).toEqual([
    "clip.mp4",
  ]);
  expect((await put(target("clip.mp4"), clip)).status).toBe(200);
  const ready = await (await post(input)).json();
  expect(ready.status).toBe("ready");
  expect(await (await post(input)).json()).toEqual(ready);
  expect((await put(target("clip.mp4"), clip)).status).toBe(404);
  const slug = new URL(ready.url).pathname.slice(1);
  const base = preview + "/v/" + slug + "/1/";
  const html = await SELF.fetch(base + "index.html", {
    headers: { "Sec-Fetch-Dest": "iframe" },
  });
  expect((await html.text()).length).toBe(big.length);
  expect(html.headers.get("Content-Security-Policy")).toContain(
    "media-src " + base,
  );
  const range = await SELF.fetch(base + "clip.mp4", {
    headers: { "Sec-Fetch-Dest": "video", Range: "bytes=100-199" },
  });
  expect(range.status).toBe(206);
  expect(range.headers.get("Content-Range")).toBe("bytes 100-199/4096");
  expect(new Uint8Array(await range.arrayBuffer())).toEqual(
    clip.slice(100, 200),
  );
  const player = await SELF.fetch(base + "clip.mp4", {
    headers: { "Sec-Fetch-Dest": "iframe" },
  });
  expect(await player.text()).toContain("<video");
});
