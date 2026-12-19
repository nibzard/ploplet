import sql from "../migrations/0001_publish.sql?raw";
import links from "../migrations/0002_links.sql?raw";
import uploads from "../migrations/0003_uploads.sql?raw";
import { env, SELF } from "cloudflare:test";
import { beforeAll, expect, test } from "vitest";
import { limits } from "../src/core/ax";

// Discovery surfaces: the home prompt, the skill and the documents that
// derive from it. The tests also run the flows that the skill describes,
// so the text cannot drift from the behavior.
const root = "http://127.0.0.1:8787";
const get = (path: string, headers?: object) =>
  SELF.fetch(root + path, { headers });
const json = (data: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});
const sha256 = async (bytes: Uint8Array | string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes,
      ),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");

beforeAll(async () => {
  for (const statement of (sql + links + uploads)
    .split(";")
    .filter((s: string) => s.trim()))
    await env.DB.prepare(statement).run();
});

test("the home prompt states the goal of the user before the skill address", async () => {
  const html = await (await get("/", { Accept: "text/html" })).text();
  expect(html).toContain(
    '<link rel="alternate" type="text/markdown" href="/SKILL.md">',
  );
  expect(html).toContain("Copy prompt");
  // The copy button and the displayed text hold the same prompt.
  const prompt = html.match(/data-copy="([^"]*)"/)![1];
  expect(html).toContain("<pre>" + prompt + "</pre>");
  expect(prompt.startsWith("I want to")).toBe(true);
  expect(prompt).toContain(root + "/SKILL.md");
  expect(prompt.indexOf("/SKILL.md")).toBeGreaterThan(prompt.indexOf("I want"));
  expect(prompt).toContain("upload the files to 127.0.0.1:8787");
  expect(prompt).toContain("send me the link");
  // The old shape, "Read <url> and do what it says", reads as an injection.
  expect(prompt).not.toMatch(/^Read /);
  expect(prompt).not.toContain("and publish what");
  expect(prompt.length).toBeLessThan(400);
  // A message that arrives during a tool call reads as injected text. The
  // page tells the user to send the prompt when the agent is idle.
  expect(html).toContain("Send it when the agent is idle");
});

test("one concise skill serves every discovery path", async () => {
  const paths = ["/", "/SKILL.md", "/agents.txt", "/llms.txt"];
  const bodies = await Promise.all(
    paths.map(async (path) => {
      const res = await get(path, { Accept: "text/markdown" });
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toContain("text/markdown");
      expect(res.headers.get("Vary")).toBe("Accept");
      return res.text();
    }),
  );
  const [skill] = bodies;
  expect(bodies.every((body) => body === skill)).toBe(true);
  expect(skill.startsWith("---\nname: ploplet\ndescription: ")).toBe(true);
  expect(skill).toContain("\n---\n# Ploplet\n");
  // Concise: the skill stays under 4 KiB.
  expect(new TextEncoder().encode(skill).length).toBeLessThan(4096);
  // The command line comes first. The HTTP requests are the fallback.
  const order = [
    "npx -y http://127.0.0.1:8787/ploplet-0.0.2.tgz ./report",
    "If npm returns",
    "## 2. HTTP requests",
    "/v1/publish",
    "## 3. Check the upload",
  ];
  const at = order.map((part) => skill.indexOf(part));
  expect(at.every((index) => index >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  for (const part of [
    "--dry-run",
    "--update",
    "ploplet-0.0.2.tgz list",
    // The npm package can be absent. The text names the error and the
    // next step, and it says what the command line does by itself.
    "E404",
    "to find the id",
    "checks the stored files",
    "makes this check itself",
    // A smoke test found "each large file" unclear. Step 2.1 now shows the
    // full shape of the request: one entry for each file, and the key.
    '{"files":{"<path>":{"sha256":"<hex digest>","size":<bytes>}},',
    '"retry_key":"<random>"}',
    // The smoke tests: name the default title, protect the key that the
    // 202 response repeats, and say that stored bytes need no upload.
    "default title is the entry file name",
    "do not print it",
    "needs no upload",
    // A fifth smoke test had 122 linked files. The skill did not say how to
    // choose between one self-contained file and several Plops.
    "do not link to each other",
    "what you changed",
    // The JSON list sets `truncated` for the preview text of a large entry
    // file. A smoke test read it as a cut in the stored file.
    "not to the stored files",
    "verify_url",
    "digest",
    "sha256",
    "write_token",
    "stays valid",
    "untrusted",
    `${limits.hours} hours`,
    `${limits.files} files`,
    `${limits.version_bytes / 1048576} MiB`,
  ])
    expect(skill).toContain(part);
  expect(skill.replaceAll(",", "")).toContain(String(limits.inline_bytes));
});

test("the skill digest, the tool description and OpenAPI agree with the skill", async () => {
  const skill = await (await get("/SKILL.md")).text();
  const index = await (
    await get("/.well-known/agent-skills/index.json")
  ).json();
  expect(index.skills).toEqual([
    { name: "ploplet", url: root + "/SKILL.md", sha256: await sha256(skill) },
  ]);
  expect(await (await get("/.well-known/ploplet.json")).json()).toMatchObject({
    publish: "/v1/publish",
    skill: "/SKILL.md",
    mcp: "/mcp",
    limits,
  });
  const list = await (
    await SELF.fetch(
      root + "/mcp",
      json({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    )
  ).json();
  expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual([
    "ploplet_publish",
    "ploplet_status",
  ]);
  const { description } = list.result.tools[0];
  for (const part of [
    "npx -y http://127.0.0.1:8787/ploplet-0.0.2.tgz",
    "/v1/publish",
    "sha256",
    "verify_url",
    "stays valid",
    String(limits.inline_bytes),
  ])
    expect(description).toContain(part);
  const api = await (await get("/openapi.json")).json();
  const { responses } = api.paths["/v1/publish"].post;
  expect(responses[200].description).toContain("verify_url");
  expect(responses[202].description).toContain("retry_key");
});

test("the flows in the skill work as the skill describes them", async () => {
  const skill = await (await get("/SKILL.md")).text();
  // One request, with the exact body from the skill.
  const [, address, body] = skill.match(
    /curl -sS (\S+) -H 'Content-Type: application\/json' -d '(.+)'\n/,
  )!;
  expect(address).toBe(root + "/v1/publish");
  const first = await (
    await SELF.fetch(address, json(JSON.parse(body)))
  ).json();
  expect(first.status).toBe("ready");
  expect(first.verify_url).toBe(first.url + ".json");
  // The skill: the default title is the entry file name.
  expect(first.title).toBe("index.html");
  const check = async (item: { verify_url: string }, files: object[]) =>
    expect(await (await SELF.fetch(item.verify_url)).json()).toMatchObject({
      files,
    });
  const hello = "<h1>Hello, world!</h1>";
  await check(first, [
    { path: "index.html", digest: await sha256(hello), size: 22 },
  ]);
  // An update, with the fields that the skill names.
  const second = await (
    await SELF.fetch(
      address,
      json({
        files: { "index.html": "New" },
        id: first.id,
        write_token: first.write_token,
        expected_version: 1,
        retry_key: crypto.randomUUID(),
      }),
    )
  ).json();
  expect(second).toMatchObject({ status: "ready", url: first.url, version: 2 });
  expect(second).not.toHaveProperty("write_token");
  await check(second, [
    { path: "index.html", digest: await sha256("New"), size: 3 },
  ]);
  // A large file, with the request shape from the skill and its three
  // requests.
  const [, shape] = skill.match(
    /1\. Send `POST \/v1\/publish` with `([^`]+)`\./,
  )!;
  const big = new Uint8Array(60000).fill(120);
  const key = crypto.randomUUID();
  const data = JSON.parse(
    shape
      .replaceAll("<path>", "index.html")
      .replaceAll("<hex digest>", await sha256(big))
      .replaceAll("<bytes>", String(big.length))
      .replaceAll("<random>", key),
  );
  expect(data.files).toEqual({
    "index.html": { sha256: await sha256(big), size: big.length },
  });
  const pending = await (await SELF.fetch(address, json(data))).json();
  expect(pending).toMatchObject({ status: "pending" });
  expect(pending).not.toHaveProperty("url");
  expect(pending.uploads).toHaveLength(1);
  // The skill: do not print the 202 response, because it repeats the key.
  expect(pending.retry_key).toBe(data.retry_key);
  const put = await SELF.fetch(pending.uploads[0].url, {
    method: "PUT",
    body: big,
  });
  expect(put.status).toBe(200);
  const ready = await (await SELF.fetch(address, json(data))).json();
  expect(ready.status).toBe("ready");
  const listed = await (await SELF.fetch(ready.verify_url)).json();
  expect(listed.files).toEqual([
    { path: "index.html", digest: await sha256(big), size: big.length },
  ]);
  // The skill: `truncated` refers to the preview text, not to the stored files.
  expect(listed.truncated).toBe(true);
  expect(listed.untrusted_content.length).toBe(16384);
  // The skill: a file with bytes that the Plop already stores needs no upload.
  const same = await (
    await SELF.fetch(
      address,
      json({
        files: data.files,
        id: ready.id,
        write_token: ready.write_token,
        expected_version: 1,
        retry_key: crypto.randomUUID(),
      }),
    )
  ).json();
  expect(same).toMatchObject({ status: "ready", version: 2 });
});
