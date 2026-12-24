// ABOUTME: Tests that a Plop with no expiry stays readable through time.
// ABOUTME: It covers the viewer, the API, the cleanup sweep and a takedown.
import { env, SELF } from "cloudflare:test";
import { migrate } from "./migrate";
import { sweep } from "../src/index";
import { beforeAll, test, expect } from "vitest";

const root = "http://127.0.0.1:8787";
const post = (input: unknown, path = "/v1/publish") =>
  SELF.fetch(root + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
const files = { "index.html": "<h1>Hi</h1>" };
type Answer = {
  id: string;
  url: string;
  write_token?: string;
  [key: string]: unknown;
};
const read = async <T extends object = Answer>(
  res: Response,
): Promise<T> => (await res.json()) as T;
beforeAll(migrate);

/** Makes a Plop whose expiry passed, and that has no expiry any more. */
async function kept() {
  const made = await read(await post({ files, title: "Kept report" }));
  await env.DB.prepare("UPDATE plops SET permanent=1, expires=? WHERE id=?")
    .bind(Date.now() - 3600000, made.id)
    .run();
  return { ...made, auth: { id: made.id, write_token: made.write_token } };
}
const gone = async (url: string) => {
  for (const path of ["", ".json", ".md", "/og.png"])
    expect((await SELF.fetch(url + path)).status).toBe(404);
};

test("a Plop with no expiry stays readable after its old expiry", async () => {
  const item = await kept();
  const html = await (await SELF.fetch(item.url)).text();
  expect(html).toContain("let expires=null");
  // The reader of this Plop cannot buy a longer life.
  expect(html).not.toContain('id="keep-link"');
  expect(html).not.toContain("Invalid Date");
  expect(await (await SELF.fetch(item.url + ".md")).text()).toContain(
    "Does not expire",
  );
  const meta = await read(await SELF.fetch(item.url + ".json"));
  expect(meta).toHaveProperty("expires_at", null);
  const src = String(meta.src);
  expect(
    await (
      await SELF.fetch(src, { headers: { "Sec-Fetch-Dest": "iframe" } })
    ).text(),
  ).toBe(files["index.html"]);
  expect((await SELF.fetch(src + "?download=1")).status).toBe(200);
});

test("the API reports no expiry and still accepts an update", async () => {
  const item = await kept();
  const call = async (name: string, args: object) =>
    JSON.parse(
      (
        await read<{ result: { content: { text: string }[] } }>(
          await post(
            {
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name, arguments: args },
            },
            "/mcp",
          ),
        )
      ).result.content[0].text,
    );
  expect(await call("ploplet_status", item.auth)).toMatchObject({
    status: "ready",
    version: 1,
    expires_at: null,
  });
  // The call changes nothing and reports the retention.
  const extended = await read(await post(item.auth, "/v1/extend"));
  expect(extended).toMatchObject({
    status: "ready",
    version: 1,
    expires_at: null,
    retention: "permanent",
  });
  const before = await env.DB.prepare(
    "SELECT expires, permanent FROM plops WHERE id=?",
  )
    .bind(item.id)
    .first();
  const update = {
    ...item.auth,
    expected_version: 1,
    files: { "index.html": "<h1>V2</h1>" },
    retry_key: crypto.randomUUID(),
  };
  const second = await read(await post(update));
  expect(second).toMatchObject({ status: "ready", version: 2 });
  expect(second).toHaveProperty("expires_at", null);
  // A repeated publish returns the same answer.
  expect(await read(await post(update))).toEqual(second);
  const after = await env.DB.prepare(
    "SELECT expires, permanent, updated FROM plops WHERE id=?",
  )
    .bind(item.id)
    .first();
  expect(after).toMatchObject({ expires: before!.expires, permanent: 1 });
  expect(after!.updated).toBeGreaterThan(0);
});

test("the cleanup sweep keeps a Plop with no expiry and removes an expired one", async () => {
  const item = await kept();
  const other = await read(await post({ files }));
  await env.DB.prepare("UPDATE plops SET expires=0 WHERE id=?")
    .bind(other.id)
    .run();
  await sweep(env, Date.now() + 20000);
  expect((await SELF.fetch(item.url)).status).toBe(200);
  expect(
    await env.DB.prepare("SELECT 1 FROM plops WHERE id=?")
      .bind(item.id)
      .first(),
  ).toBeTruthy();
  await gone(other.url);
  expect(
    (await env.FILES.list({ prefix: other.id + "/" })).objects,
  ).toHaveLength(0);
});

test("a Plop with no expiry takes live connections that stay open", async () => {
  const item = await kept();
  const response = await SELF.fetch(item.url + "/live", {
    headers: { Origin: root, Upgrade: "websocket" },
  });
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  socket.accept();
  try {
    // An alarm at the old expiry would close the socket before this.
    await new Promise((done) => setTimeout(done, 300));
    expect(socket.readyState).toBe(1);
    const message = new Promise((resolve) =>
      socket.addEventListener("message", (event) => resolve(event.data), {
        once: true,
      }),
    );
    await post({
      ...item.auth,
      expected_version: 1,
      files: { "index.html": "<h1>V2</h1>" },
    });
    expect(await message).toBe("2");
  } finally {
    socket.close();
  }
});

test("a takedown and a delete remove a Plop with no expiry", async () => {
  const item = await kept();
  // `npm run takedown` runs this statement.
  await env.DB.prepare("UPDATE plops SET expires=0, permanent=0 WHERE id=?")
    .bind(item.id)
    .run();
  await gone(item.url);
  expect((await post(item.auth, "/v1/extend")).status).toBe(404);
  await sweep(env, Date.now() + 20000);
  expect(
    (await env.FILES.list({ prefix: item.id + "/" })).objects,
  ).toHaveLength(0);
  const second = await kept();
  expect(await read(await post(second.auth, "/v1/delete"))).toMatchObject({
    status: "deleted",
  });
  await gone(second.url);
  expect(
    await env.DB.prepare("SELECT 1 FROM plops WHERE id=?")
      .bind(second.id)
      .first(),
  ).toBeNull();
});
