// ABOUTME: Tests access controls and isolation in the Ploplet Worker.
// ABOUTME: Checks how the Worker handles invalid requests and stored files.
import sql from "../migrations/0001_publish.sql?raw";
import links from "../migrations/0002_links.sql?raw";
import uploads from "../migrations/0003_uploads.sql?raw";
import created from "../migrations/0004_extend.sql?raw";
import committed from "../migrations/0005_versions.sql?raw";
import waitlistSql from "../migrations/0006_waitlist.sql?raw";
import { env, SELF } from "cloudflare:test";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { limits } from "../src/core/ax";
import { network } from "../src/core/auth";
import worker, { orphans, sweep } from "../src/index";
import { purge, upload } from "../src/handlers/publish";

const root = "http://127.0.0.1:8787";
const preview = "http://localhost:8787";
const post = (input: unknown, path = "/v1/publish", ip?: string) =>
  SELF.fetch(root + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(ip && { "CF-Connecting-IP": ip }),
    },
    body: JSON.stringify(input),
  });
const sha256 = async (value: string | Uint8Array) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        typeof value === "string" ? new TextEncoder().encode(value) : value,
      ),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
const files = { "index.html": "<h1>Hi</h1>", "a.css": "p{color:red}" };
const slugOf = (url: string) => new URL(url).pathname.slice(1);
// A fake digest for a file whose bytes the test never uploads.
const fake = (n: number) => n.toString(16).padStart(64, "0");

beforeAll(async () => {
  for (const statement of (sql + links + uploads + created + committed + waitlistSql)
    .split(";")
    .filter((s: string) => s.trim()))
    await env.DB.prepare(statement).run();
});
beforeEach(() => env.DB.prepare("DELETE FROM rate_buckets").run());

test("a known retry key does not give the token or the id", async () => {
  const key = "123e4567-e89b-12d3-a456-426614174000";
  const first = await (await post({ files, retry_key: key })).json();
  expect(first.status).toBe("ready");
  // The old scheme: anyone could compute both from the key.
  expect(first.write_token).not.toBe("plp_w_" + (await sha256("write:" + key)));
  expect(first.id.replaceAll("-", "").slice(0, 8)).not.toBe(
    (await sha256("id:" + key)).slice(0, 8),
  );
  // A lost answer comes back with the token soon after the publish.
  expect(await (await post({ files, retry_key: key })).json()).toEqual(first);
  // Later, the same key and the public file list give no token.
  await env.DB.prepare("UPDATE plops SET created=created-?")
    .bind(16 * 60000)
    .run();
  const late = await (await post({ files, retry_key: key })).json();
  expect(late).toMatchObject({ status: "ready", id: first.id });
  expect(late).not.toHaveProperty("write_token");
});

test("a pending answer repeats only a key that the server made", async () => {
  const big = "x".repeat(40000);
  const staged = {
    "index.html": { sha256: await sha256(big), size: big.length },
  };
  const own = await (
    await post({ files: staged, retry_key: crypto.randomUUID() })
  ).json();
  expect(own.status).toBe("pending");
  expect(own).not.toHaveProperty("retry_key");
  const made = await (await post({ files: staged })).json();
  expect(made.status).toBe("pending");
  expect(made.retry_key).toMatch(/^[0-9a-f-]{36}$/);
  const put = await SELF.fetch(made.uploads[0].url, {
    method: "PUT",
    body: big,
  });
  expect(put.status).toBe(200);
  const ready = await (
    await post({ files: staged, retry_key: made.retry_key })
  ).json();
  expect(ready.status).toBe("ready");
  expect(ready.write_token).toMatch(/^plp_w_[0-9a-f]{64}$/);
});

test("publish calls are limited for each IPv6 /64 network", async () => {
  expect(network("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
  expect(network("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
  expect(network("::ffff:192.0.2.1")).toBe("192.0.2.1");
  expect(network("192.0.2.1")).toBe("192.0.2.1");
  // An address with more than eight groups is its own key.
  expect(network("1:2:3:4:5:6:7:8::9:10")).toBe("1:2:3:4:5:6:7:8::9:10");
  // An empty file map is refused, but the call still counts.
  const call = (ip: string) =>
    post({ files: {}, retry_key: crypto.randomUUID() }, "/v1/publish", ip);
  for (let i = 0; i < limits.writes_per_hour; i++)
    expect((await call("2001:db8:1:2::" + (i + 1).toString(16))).status).toBe(
      400,
    );
  expect((await call("2001:db8:1:2::ffff")).status).toBe(429);
  expect((await call("2001:db8:1:3::1")).status).toBe(400);
  // The table holds no address, and no plain hash of one.
  const rows = await env.DB.prepare("SELECT bucket FROM rate_buckets").all<{
    bucket: string;
  }>();
  const hour = Math.floor(Date.now() / 3600000);
  const plain = await sha256("2001:db8:1:2::/64:" + hour);
  expect(rows.results.some((r) => r.bucket === plain)).toBe(false);
});

test("pending uploads of one Plop have a byte cap", async () => {
  const first = await (await post({ files })).json();
  // Two files fill one version, with room for index.html.
  const update = (n: number, size = 10 * 1048576 - 16) => ({
    id: first.id,
    write_token: first.write_token,
    expected_version: 1,
    retry_key: crypto.randomUUID(),
    files: {
      "index.html": "<h1>New</h1>",
      "a.bin": { sha256: fake(n), size },
      "b.bin": { sha256: fake(n + 1), size },
    },
  });
  // About 20 MiB pending, then about 40 MiB: just under the cap.
  expect((await post(update(1))).status).toBe(202);
  expect((await post(update(3))).status).toBe(202);
  // The same files under a new key count once.
  expect((await post(update(1))).status).toBe(202);
  // Two more small files go above the cap.
  const over = await post(update(5, 100));
  expect(over.status).toBe(413);
  expect((await over.json()).code).toBe("staged_limit");
  // No version was used.
  const listed = await (await SELF.fetch(first.url + ".json")).json();
  expect(listed.version).toBe(1);
});

test("a repeated upload of stored bytes writes nothing new", async () => {
  const big = new TextEncoder().encode("y".repeat(40000));
  const input = {
    files: { "index.html": { sha256: await sha256(big), size: big.length } },
    retry_key: crypto.randomUUID(),
  };
  const plan = await (await post(input)).json();
  const url = plan.uploads[0].url;
  expect((await SELF.fetch(url, { method: "PUT", body: big })).status).toBe(
    200,
  );
  const stored = await env.FILES.list();
  const digest = await sha256(big);
  const uploaded = stored.objects.find((o) => o.key.endsWith(digest));
  expect(uploaded).toBeDefined();
  const again = await SELF.fetch(url, { method: "PUT", body: big });
  expect(again.status).toBe(200);
  const head = await env.FILES.head(uploaded!.key);
  expect(head?.uploaded.getTime()).toBe(uploaded!.uploaded.getTime());
});

test("the cleanup job clears a backlog and keeps live bytes", async () => {
  const now = Date.now();
  const statements = [];
  for (let i = 0; i < 120; i++) {
    const id = `00000000-0000-4000-a000-${String(i).padStart(12, "0")}`;
    await env.FILES.put(id + "/" + fake(i), "x");
    statements.push(
      env.DB.prepare(
        "INSERT INTO plops(id,write_hash,expires,slug,created) VALUES(?,?,?,?,?)",
      ).bind(id, "h", now - 1000, "old-" + i, now - 2000),
      env.DB.prepare(
        "INSERT INTO plop_versions(id,version,title,entry,manifest,retry_hash,committed) VALUES(?,?,?,?,?,?,?)",
      ).bind(id, 1, "t", "a", "[]", "r" + i, now - 2000),
    );
  }
  await env.DB.batch(statements);
  // An abandoned upload, and a stale row whose bytes a live row still needs.
  const lost = "11111111-1111-4111-a111-111111111111";
  await env.FILES.put(lost + "/" + fake(900), "x");
  await env.FILES.put(lost + "/" + fake(901), "x");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO uploads VALUES(?,?,?,?,?)").bind(
      "t1",
      lost,
      fake(900),
      1,
      now - 1,
    ),
    env.DB.prepare("INSERT INTO uploads VALUES(?,?,?,?,?)").bind(
      "t2",
      lost,
      fake(901),
      1,
      now - 1,
    ),
    env.DB.prepare("INSERT INTO uploads VALUES(?,?,?,?,?)").bind(
      "t3",
      lost,
      fake(901),
      1,
      now + 3600000,
    ),
  ]);
  const live = await (await post({ files })).json();
  await sweep(env, Date.now() + 20000);
  const left = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM plops WHERE expires<=?",
  )
    .bind(now)
    .first<number>("n");
  expect(left).toBe(0);
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM plop_versions WHERE id LIKE '00000000-%'",
    ).first<number>("n"),
  ).toBe(0);
  const keys = (await env.FILES.list()).objects.map((o) => o.key);
  expect(keys.some((k) => k.startsWith("00000000-"))).toBe(false);
  expect(keys).not.toContain(lost + "/" + fake(900));
  expect(keys).toContain(lost + "/" + fake(901));
  const tickets = await env.DB.prepare(
    "SELECT token_hash FROM uploads WHERE id=? ORDER BY token_hash",
  )
    .bind(lost)
    .all<{ token_hash: string }>();
  expect(tickets.results.map((r) => r.token_hash)).toEqual(["t3"]);
  expect((await SELF.fetch(live.url + ".json")).status).toBe(200);
});

test("the write token deletes a Plop with every version and file", async () => {
  const first = await (await post({ files })).json();
  const second = await (
    await post({
      id: first.id,
      write_token: first.write_token,
      expected_version: 1,
      files: { "index.html": "<h1>Two</h1>" },
    })
  ).json();
  expect(second.version).toBe(2);
  const body = { id: first.id, write_token: first.write_token };
  expect(
    (await post({ ...body, write_token: "plp_w_wrong" }, "/v1/delete")).status,
  ).toBe(404);
  const done = await post(body, "/v1/delete");
  expect(done.status).toBe(200);
  expect(await done.json()).toMatchObject({
    status: "deleted",
    id: first.id,
    url: first.url,
  });
  for (const url of [first.url, first.url + ".json", first.url + ".md"])
    expect((await SELF.fetch(url)).status).toBe(404);
  const asset = preview + "/v/" + slugOf(first.url) + "/1/a.css?download=1";
  expect((await SELF.fetch(asset)).status).toBe(404);
  const listed = await env.FILES.list({ prefix: first.id + "/" });
  expect(listed.objects).toHaveLength(0);
  for (const table of ["plops", "plop_versions", "uploads"])
    expect(
      await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE id=?`)
        .bind(first.id)
        .first<number>("n"),
    ).toBe(0);
  expect((await post(body, "/v1/delete")).status).toBe(404);
});

test("an older version stops serving a few minutes after a newer one", async () => {
  const first = await (await post({ files })).json();
  await post({
    id: first.id,
    write_token: first.write_token,
    expected_version: 1,
    files: { "index.html": "<h1>Two</h1>", "b.css": "p{color:blue}" },
  });
  const v1 = preview + "/v/" + slugOf(first.url) + "/1/a.css?download=1";
  const v2 = preview + "/v/" + slugOf(first.url) + "/2/b.css?download=1";
  // An open viewer can still finish loading the older version.
  expect((await SELF.fetch(v1)).status).toBe(200);
  await env.DB.prepare(
    "UPDATE plop_versions SET committed=committed-? WHERE id=? AND version=2",
  )
    .bind(6 * 60000, first.id)
    .run();
  expect((await SELF.fetch(v1)).status).toBe(404);
  expect((await SELF.fetch(v2)).status).toBe(200);
});

test("programs, installers and format characters are refused", async () => {
  for (const name of [
    "setup.exe",
    "app/Installer.MSI",
    "disk.dmg",
    "macro.xlsm",
    "setup.exe.",
    "setup.exe ",
    "run.command",
    "link.url",
  ]) {
    const res = await post({
      files: {
        "index.html": "<h1>Hi</h1>",
        [name]: { sha256: fake(1), size: 1 },
      },
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.code).toBe("blocked_type");
    expect(data.message).toContain(name.normalize("NFC"));
  }
  // A right-to-left override can disguise a name: "report‮fdp.exe".
  expect(
    (await post({ files: { "report‮fdp.html": "<h1>Hi</h1>" } })).status,
  ).toBe(400);
  // Archives and scripts that a page needs still work.
  const zipBytes = new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...Array(18).fill(0)]);
  const zipKey = crypto.randomUUID();
  const zipInput = {
    files: {
      "index.html": "<h1>Hi</h1>",
      "app.js": "1",
      "data.zip": { sha256: await sha256(zipBytes), size: zipBytes.length },
    },
    retry_key: zipKey,
  };
  const plan = await post(zipInput);
  expect(plan.status).toBe(202);
  const planBody = await plan.json();
  expect(
    (await SELF.fetch(planBody.uploads[0].url, { method: "PUT", body: zipBytes }))
      .status,
  ).toBe(200);
  const ok = await post(zipInput);
  expect(ok.status).toBe(200);
  expect((await ok.json()).status).toBe("ready");
});

test("media loads by address, and other sites cannot embed it", async () => {
  // Larger than the old base64 limit of about 125 KB.
  const image = new Uint8Array(300000).map((_, i) => i % 256);
  const pdf = new TextEncoder().encode("%PDF-1.7\n" + "%".repeat(200000));
  const input = {
    files: {
      "chart.png": { sha256: await sha256(image), size: image.length },
      "report.pdf": { sha256: await sha256(pdf), size: pdf.length },
    },
    entry: "chart.png",
    retry_key: crypto.randomUUID(),
  };
  const plan = await (await post(input)).json();
  for (const item of plan.uploads)
    await SELF.fetch(item.url, {
      method: "PUT",
      body: item.path === "chart.png" ? image : pdf,
    });
  const ready = await (await post(input)).json();
  expect(ready.status).toBe("ready");
  const base = preview + "/v/" + slugOf(ready.url) + "/1/";
  const load = (name: string, headers: Record<string, string>) =>
    SELF.fetch(base + name, { headers });
  const page = await load("chart.png", { "Sec-Fetch-Dest": "iframe" });
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain(`src="${base}chart.png"`);
  expect(html).not.toContain("base64");
  expect(page.headers.get("Content-Security-Policy")).toContain(
    `img-src ${preview};`,
  );
  const reader = await load("report.pdf", { "Sec-Fetch-Dest": "iframe" });
  expect(reader.status).toBe(200);
  const script = await reader.text();
  expect(script).toContain(`url:"${base}report.pdf"`);
  expect(reader.headers.get("Content-Security-Policy")).toContain(
    `connect-src ${preview};`,
  );
  // The reader fetches from its sandboxed frame, so the origin is "null".
  const fetched = await load("report.pdf", {
    "Sec-Fetch-Dest": "empty",
    Origin: "null",
  });
  expect(fetched.status).toBe(200);
  expect(fetched.headers.get("Access-Control-Allow-Origin")).toBe("*");
  expect((await fetched.arrayBuffer()).byteLength).toBe(pdf.length);
  expect(
    (
      await load("report.pdf", {
        "Sec-Fetch-Dest": "empty",
        Origin: "https://example.org",
      })
    ).status,
  ).toBe(404);
  // Each answer is read to the end. A body that nothing reads makes the test
  // runtime print an error that does not come from the Worker.
  const imageBytes = async (headers: Record<string, string>) => {
    const res = await load("chart.png", headers);
    return { status: res.status, bytes: (await res.arrayBuffer()).byteLength };
  };
  expect(await imageBytes({ "Sec-Fetch-Dest": "image" })).toEqual({
    status: 200,
    bytes: image.length,
  });
  for (const referer of ["https://example.org/page", "not a url"])
    expect(
      (await imageBytes({ "Sec-Fetch-Dest": "image", Referer: referer }))
        .status,
    ).toBe(404);
  expect(
    await imageBytes({
      "Sec-Fetch-Dest": "image",
      Referer: preview + "/v/x/1/index.html",
    }),
  ).toEqual({ status: 200, bytes: image.length });
  expect(
    (
      await SELF.fetch(base + "chart.png?download=1", {
        headers: { Referer: "https://example.org/" },
      })
    ).status,
  ).toBe(404);
});

test("responses carry nosniff, and the text view runs no script", async () => {
  const home = await SELF.fetch(root + "/");
  expect(home.headers.get("X-Content-Type-Options")).toBe("nosniff");
  // HSTS goes out over HTTPS only.
  expect(home.headers.get("Strict-Transport-Security")).toBeNull();
  const made = await (await post({ files })).json();
  const text = await SELF.fetch(made.url + ".md");
  expect(text.headers.get("Content-Security-Policy")).toBe(
    "default-src 'none'; sandbox",
  );
  expect(text.headers.get("X-Content-Type-Options")).toBe("nosniff");
});

/** Makes a Plop with one pending upload for its next version. */
async function pendingUpdate(big: string) {
  const first = await (await post({ files })).json();
  const plan = await (
    await post({
      id: first.id,
      write_token: first.write_token,
      expected_version: 1,
      retry_key: crypto.randomUUID(),
      files: { "index.html": { sha256: await sha256(big), size: big.length } },
    })
  ).json();
  return { first, url: plan.uploads[0].url as string };
}
const stored = async (id: string) =>
  (await env.FILES.list({ prefix: id + "/" })).objects.map((o) => o.key);

test("an upload that ends after a delete leaves no bytes", async () => {
  const big = "z".repeat(50000);
  const { first, url } = await pendingUpdate(big);
  const bytes = new TextEncoder().encode(big);
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const put = upload(
    env,
    url.split("/").pop()!,
    new Request(url, { method: "PUT", body: readable }),
  );
  await writer.write(bytes.slice(0, 100));
  const body = { id: first.id, write_token: first.write_token };
  expect((await post(body, "/v1/delete")).status).toBe(200);
  await writer.write(bytes.slice(100));
  await writer.close();
  expect((await put).status).toBe(404);
  expect(await stored(first.id)).toEqual([]);
});

test("an upload with a wrong length or digest stores nothing", async () => {
  const big = "w".repeat(50000);
  const { first, url } = await pendingUpdate(big);
  const before = await stored(first.id);
  // The request takes the HTTP path, as a client sends it. A direct call
  // with a wrong length makes the test runtime print errors that do not
  // come from the Worker.
  const send = (text: string) =>
    SELF.fetch(url, { method: "PUT", body: text });
  for (const [text, code] of [
    [big.slice(1), "size_mismatch"],
    [big + "w", "size_mismatch"],
    ["v" + big.slice(1), "digest_mismatch"],
  ]) {
    const res = await send(text);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe(code);
  }
  expect(await stored(first.id)).toEqual(before);
  expect((await send(big)).status).toBe(200);
});

test("a commit keeps the cap on files that it does not use", async () => {
  const big = "q".repeat(50000);
  const { first, url } = await pendingUpdate(big);
  expect((await SELF.fetch(url, { method: "PUT", body: big })).status).toBe(200);
  const done = await post({
    id: first.id,
    write_token: first.write_token,
    expected_version: 1,
    files: { "index.html": "small" },
  });
  expect((await done.json()).version).toBe(2);
  const key = first.id + "/" + (await sha256(big));
  expect(await stored(first.id)).toContain(key);
  const rows = () =>
    env.DB.prepare("SELECT COUNT(*) AS n FROM uploads WHERE id=?")
      .bind(first.id)
      .first("n");
  expect(await rows()).toBe(1);
  // The cleanup job deletes the unused file when its ticket expires.
  await env.DB.prepare("UPDATE uploads SET expires=1 WHERE id=?")
    .bind(first.id)
    .run();
  await sweep(env, Date.now() + 20000);
  expect(await rows()).toBe(0);
  expect(await stored(first.id)).not.toContain(key);
  expect((await SELF.fetch(first.url)).status).toBe(200);
});

test("the cleanup job deletes old files that nothing needs", async () => {
  const live = await (await post({ files })).json();
  const { first } = await pendingUpdate("p".repeat(40000));
  const kept = [...(await stored(live.id)), ...(await stored(first.id))];
  const lost = "22222222-2222-4222-a222-222222222222";
  await env.FILES.put(lost + "/og-v1.png", "x");
  await env.FILES.put("other/file", "x");
  // A new file can belong to a publish in progress.
  await orphans(env, Date.now() - 3600000);
  expect(await stored(lost)).toHaveLength(1);
  await orphans(env, Date.now() + 1000);
  expect(await stored(lost)).toHaveLength(0);
  const keys = (await env.FILES.list()).objects.map((o) => o.key);
  expect(keys).toEqual(expect.arrayContaining([...kept, "other/file"]));
});

test("a large text file streams as escaped plain text", async () => {
  // Three-byte characters cross the borders of the stream pieces.
  const big = "<b>**界**</b>\n".repeat(80000);
  const size = new TextEncoder().encode(big).length;
  expect(size).toBeGreaterThan(1048576);
  const input = {
    files: { "big.md": { sha256: await sha256(big), size } },
    retry_key: crypto.randomUUID(),
  };
  const plan = await (await post(input)).json();
  await SELF.fetch(plan.uploads[0].url, { method: "PUT", body: big });
  const ready = await (await post(input)).json();
  const res = await SELF.fetch(
    preview + "/v/" + slugOf(ready.url) + "/1/big.md",
    { headers: { "Sec-Fetch-Dest": "iframe" } },
  );
  expect(res.headers.get("Content-Type")).toBe("text/html;charset=utf-8");
  const html = await res.text();
  const text = html.slice(html.indexOf('<pre class="raw">') + 17);
  expect(text).toBe(
    big.replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</pre></html>",
  );
  const listed = await (await SELF.fetch(ready.url + ".json")).json();
  expect(listed.truncated).toBe(true);
});

test("an empty file shows, and a script downloads as text", async () => {
  const made = await (
    await post({ files: { "index.html": "", "app.js": "1" } })
  ).json();
  const listed = await (await SELF.fetch(made.url + ".json")).json();
  expect(listed.untrusted_content).toBe("");
  const script = preview + "/v/" + slugOf(made.url) + "/1/app.js";
  const saved = await SELF.fetch(script + "?download=1");
  expect(saved.headers.get("Content-Disposition")).toContain("app.js.txt");
  // A page still loads the script under its own name.
  const loaded = await SELF.fetch(script, {
    headers: { "Sec-Fetch-Dest": "script" },
  });
  expect(loaded.headers.get("Content-Type")).toContain("text/javascript");
});

test("404 seal is bounded for long paths", async () => {
  const manyWords = "/" + Array(200).fill("rayuka").join("-");
  const res1 = await SELF.fetch(root + manyWords, {
    headers: { Accept: "text/html" },
  });
  expect(res1.status).toBe(404);
  const html1 = await res1.text();
  expect(html1).not.toContain('class="seal faded"');
  expect(html1.length).toBeLessThan(30000);

  const longWord = "/" + "a".repeat(2000);
  const res2 = await SELF.fetch(root + longWord, {
    headers: { Accept: "text/html" },
  });
  expect(res2.status).toBe(404);
  const html2 = await res2.text();
  expect(html2).not.toContain('class="seal faded"');
  expect(html2.length).toBeLessThan(30000);
});

test("a pending staged publish cannot be taken over with another manifest", async () => {
  const key = crypto.randomUUID();
  const big = "z".repeat(40000);
  const staged = {
    "index.html": { sha256: await sha256(big), size: big.length },
  };
  const pending = await post({ files: staged, retry_key: key });
  expect(pending.status).toBe(202);
  const plan = await pending.json();

  // Attacker with the same retry key tries an inline manifest.
  const hijacked = await post({
    files: { "index.html": "<h1>hijacked</h1>" },
    retry_key: key,
  });
  expect(hijacked.status).toBe(409);
  expect((await hijacked.json()).code).toBe("retry_conflict");

  // Attacker tries a different staged file with the same retry key.
  const other = "y".repeat(40000);
  const hijackedStaged = await post({
    files: { "index.html": { sha256: await sha256(other), size: other.length } },
    retry_key: key,
  });
  expect(hijackedStaged.status).toBe(409);
  expect((await hijackedStaged.json()).code).toBe("retry_conflict");

  // Original publisher still completes the upload and commits.
  const put = await SELF.fetch(plan.uploads[0].url, { method: "PUT", body: big });
  expect(put.status).toBe(200);
  const ready = await post({ files: staged, retry_key: key });
  expect(ready.status).toBe(200);
  expect((await ready.json()).status).toBe("ready");
});

test("rate-limited requests do not keep incrementing hits in D1", async () => {
  const ip = "198.51.100.77";
  for (let i = 0; i < limits.writes_per_hour; i++)
    expect(
      (await post({ files: {}, retry_key: crypto.randomUUID() }, "/v1/publish", ip))
        .status,
    ).toBe(400);
  for (let i = 0; i < 5; i++)
    expect(
      (await post({ files: {}, retry_key: crypto.randomUUID() }, "/v1/publish", ip))
        .status,
    ).toBe(429);
  const row = await env.DB.prepare("SELECT MAX(hits) AS hits FROM rate_buckets").first<{
    hits: number;
  }>();
  expect(row?.hits).toBe(limits.writes_per_hour);
});

test("live room caps concurrent sockets and viewer reloads on 404", async () => {
  const made = await (await post({ files })).json();
  const viewerHtml = await (
    await SELF.fetch(made.url, { headers: { Accept: "text/html" } })
  ).text();
  // Viewer reloads when refresh() gets 404 (takedown/delete) and jitters reconnect.
  expect(viewerHtml).toContain("response.status===404");
  expect(viewerHtml).toContain("Math.random()");

  const sockets: WebSocket[] = [];
  const liveUrl = made.url + "/live";
  try {
    let rejected = 0;
    for (let i = 0; i < 105; i++) {
      const res = await SELF.fetch(liveUrl, {
        headers: {
          Upgrade: "websocket",
          Origin: root,
          "CF-Connecting-IP": `198.51.101.${(i % 200) + 1}`,
        },
      });
      if (res.status === 101 && res.webSocket) {
        res.webSocket.accept();
        sockets.push(res.webSocket);
      } else if (res.status === 429) {
        rejected++;
      }
    }
    expect(sockets.length).toBeLessThanOrEqual(100);
    expect(rejected).toBeGreaterThan(0);
  } finally {
    for (const ws of sockets) ws.close();
  }
});

test("purge checks expiry before deleting R2 objects or uploads", async () => {
  const made = await (await post({ files })).json();
  // Plop is still live; purge with current time must keep its files intact.
  await purge(env, made.id, Date.now());
  const listed = await env.FILES.list({ prefix: made.id + "/" });
  expect(listed.objects.length).toBeGreaterThan(0);
  expect((await SELF.fetch(made.url + ".json")).status).toBe(200);
});

test("sweep isolates a failing purge and scheduled handler runs cleanup", async () => {
  const first = await (await post({ files })).json();
  const second = await (await post({ files })).json();
  await env.DB.prepare("UPDATE plops SET expires=1 WHERE id IN (?,?)")
    .bind(first.id, second.id)
    .run();

  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const origList = env.FILES.list.bind(env.FILES);
  const failingEnv = {
    ...env,
    FILES: Object.assign(Object.create(Object.getPrototypeOf(env.FILES)), env.FILES, {
      list: (opts?: R2ListOptions) => {
        if (opts?.prefix === first.id + "/")
          return Promise.reject(new Error("simulated R2 outage"));
        return origList(opts);
      },
      delete: env.FILES.delete.bind(env.FILES),
    }),
  };
  try {
    await sweep(failingEnv, Date.now() + 20000);
    expect(errSpy).toHaveBeenCalled();
    // Second expired Plop was still purged despite the first failing.
    expect(
      await env.DB.prepare("SELECT id FROM plops WHERE id=?")
        .bind(second.id)
        .first(),
    ).toBeNull();
  } finally {
    errSpy.mockRestore();
  }

  // Scheduled handler cleans up the remaining expired Plop once R2 recovers.
  await worker.scheduled(
    {} as ScheduledController,
    env,
    {} as ExecutionContext,
  );
  expect(
    await env.DB.prepare("SELECT id FROM plops WHERE id=?")
      .bind(first.id)
      .first(),
  ).toBeNull();
});

test("missing R2 object for a live Plop logs console.error", async () => {
  const made = await (await post({ files })).json();
  const list = await env.FILES.list({ prefix: made.id + "/" });
  await env.FILES.delete(list.objects.map((o) => o.key));

  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const md = await SELF.fetch(made.url + ".md");
    expect(md.status).toBe(404);
    const assetRes = await SELF.fetch(
      preview + "/v/" + slugOf(made.url) + "/1/index.html",
      { headers: { "Sec-Fetch-Dest": "iframe" } },
    );
    expect(assetRes.status).toBe(404);
    expect(errSpy).toHaveBeenCalledTimes(2);
    expect(String(errSpy.mock.calls[0].join(" "))).toContain(made.id);
    expect(String(errSpy.mock.calls[1].join(" "))).toContain(made.id);
  } finally {
    errSpy.mockRestore();
  }
});

test("a HEAD request with a body answers like HEAD", async () => {
  // The pool sends no body with HEAD, so the test changes the method of a
  // request that has one.
  const request = new Request(root, { method: "POST", body: "x" });
  Object.defineProperty(request, "method", { value: "HEAD" });
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const res = await worker.fetch(request, env, {} as ExecutionContext);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(errSpy).not.toHaveBeenCalled();
  } finally {
    errSpy.mockRestore();
  }
});

test("an MCP id that is not a text or a number is an invalid request", async () => {
  // The answer sends the id back. A deep one does not fit the call stack.
  const id = JSON.parse("[".repeat(5000) + "]".repeat(5000));
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const res = await post({ jsonrpc: "2.0", id, method: "ping" }, "/mcp");
    expect(await res.json()).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid request" },
    });
    expect(errSpy).not.toHaveBeenCalled();
  } finally {
    errSpy.mockRestore();
  }
});

test("broken characters in a file name or a title cause no failure", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    // The half of a character can not be a file address.
    const res = await post({
      files: { "index.html": "<h1>Hi</h1>", "a\ud800b.txt": "hi" },
    });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("invalid_path");
    // The stored title is the title that the answer gives, so the same
    // request again is the same Plop.
    const input = {
      files: { "a.md": "hi" },
      title: "x\ud800y",
      retry_key: crypto.randomUUID(),
    };
    const first = await (await post(input)).json();
    expect(first.title).toBe("x\ufffdy");
    expect(await (await post(input)).json()).toMatchObject({
      version: 1,
      title: "x\ufffdy",
    });
    // The link card draws the title as XML, which refuses some characters.
    const card = await (await post({ files, title: "a\uffffb" })).json();
    const og = await SELF.fetch(card.url + "/og.png");
    expect(og.status).toBe(200);
    expect(og.headers.get("Content-Type")).toBe("image/png");
    expect(errSpy).not.toHaveBeenCalled();
  } finally {
    errSpy.mockRestore();
  }
});

test("count requires Origin, preview serves robots.txt, HEAD works, and invalid Range returns 416", async () => {
  // N4: /v1/count rejects missing Origin.
  const noOrigin = await SELF.fetch(root + "/v1/count", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event: "open", page: "/csv-viewer" }),
  });
  expect(noOrigin.status).toBe(404);
  const withOrigin = await SELF.fetch(root + "/v1/count", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: root },
    body: JSON.stringify({ event: "open", page: "/csv-viewer" }),
  });
  expect(withOrigin.status).toBe(204);

  // L36: the preview origin blocks crawlers that collect pages. An AI that
  // reads a Plop for a person can also read its files.
  const robots = await SELF.fetch(preview + "/robots.txt");
  expect(robots.status).toBe(200);
  const rules = await robots.text();
  for (const reader of ["Googlebot", "GoogleOther", "OAI-SearchBot"])
    expect(rules.includes(`User-agent: ${reader}`), reader).toBe(false);
  expect(rules).toMatch(/User-agent: GPTBot\n[^]*\nDisallow: \/\n\n/);
  expect(rules).toMatch(/\n\nUser-agent: \*\nContent-Signal: .*\nAllow: \/\n$/);
  expect(rules).not.toContain("Sitemap:");

  // L8: HEAD works on app pages and returns empty body.
  const headHome = await SELF.fetch(root + "/", { method: "HEAD" });
  expect(headHome.status).toBe(200);
  expect(await headHome.text()).toBe("");

  // L31: unsatisfiable Range on video returns 416.
  const mp4 = new Uint8Array(64).fill(7);
  const vidKey = crypto.randomUUID();
  const vidReq = {
    files: { "clip.mp4": { sha256: await sha256(mp4), size: mp4.length } },
    retry_key: vidKey,
  };
  const vPlan = await (await post(vidReq)).json();
  await SELF.fetch(vPlan.uploads[0].url, { method: "PUT", body: mp4 });
  const vReady = await (await post(vidReq)).json();

  // Ask crawlers to exclude every view of a Plop from their search results.
  for (const address of [
    vReady.url,
    vReady.url + ".md",
    vReady.url + ".json",
    vReady.url + "/og.png",
    preview + "/v/" + slugOf(vReady.url) + "/1/clip.mp4?download=1",
  ]) {
    const res = await SELF.fetch(address);
    await res.arrayBuffer();
    expect(res.status, address).toBe(200);
    expect(res.headers.get("X-Robots-Tag"), address).toBe("noindex");
  }
  expect(headHome.headers.get("X-Robots-Tag")).toBeNull();

  const badRange = await SELF.fetch(
    preview + "/v/" + slugOf(vReady.url) + "/1/clip.mp4",
    { headers: { "Sec-Fetch-Dest": "video", Range: "bytes=999-1000" } },
  );
  expect(badRange.status).toBe(416);
  expect(badRange.headers.get("Content-Range")).toBe("bytes */64");
});
