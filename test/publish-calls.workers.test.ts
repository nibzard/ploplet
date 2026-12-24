// ABOUTME: Tests how many storage calls a publish makes, and that the result
// ABOUTME: stays correct when a publish skips a check of stored files.
import { env } from "cloudflare:test";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Env } from "../src/index";
import { hash } from "../src/core/auth";
import { route } from "../src/routes";

const migrations = import.meta.glob("../migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const root = "http://127.0.0.1:8787";
let calls: string[] = [];

/** Records each round trip of a statement to D1. */
function traced(statement: D1PreparedStatement): D1PreparedStatement {
  const { bind, first, all, run } = statement;
  const record =
    (call: (...args: never[]) => unknown) =>
    (...args: never[]) => {
      calls.push("d1");
      return call.apply(statement, args);
    };
  return Object.assign(statement, {
    bind: (...values: unknown[]) => traced(bind.apply(statement, values)),
    first: record(first),
    all: record(all),
    run: record(run),
  });
}
const counting = {
  ...env,
  DB: {
    prepare: (sql: string) => traced(env.DB.prepare(sql)),
    batch: (statements: D1PreparedStatement[]) => {
      calls.push("d1");
      return env.DB.batch(statements);
    },
  },
  FILES: {
    head: (key: string) => (calls.push("head"), env.FILES.head(key)),
    get: (key: string, options?: R2GetOptions) => env.FILES.get(key, options),
    delete: (keys: string | string[]) => env.FILES.delete(keys),
    put: (key: string, value: ReadableStream, options?: R2PutOptions) => (
      calls.push("put"), env.FILES.put(key, value, options)
    ),
    // A page of one file, so each test also reads the pages after the first.
    list: (options?: R2ListOptions) => (
      calls.push("list"), env.FILES.list({ ...options, limit: 1 })
    ),
  },
} as unknown as Env;
const count = (name: string) => calls.filter((c) => c === name).length;

const post = (input: unknown, target = counting, path = "/v1/publish") =>
  route(
    new Request(root + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: root },
      body: JSON.stringify(input),
    }),
    target,
  );
const read = (url: string, target = counting) =>
  route(new Request(url, { headers: { "Sec-Fetch-Dest": "iframe" } }), target);
const staged = async (text: string) => ({
  sha256: await hash(text),
  size: text.length,
});
type Pending = { uploads: { path: string; url: string }[] };
async function send(plan: Pending, texts: Record<string, string>) {
  for (const { path, url } of plan.uploads) {
    const put = new Request(url, { method: "PUT", body: texts[path] });
    expect((await route(put, counting)).status).toBe(200);
  }
}
const texts = { "a.txt": "a".repeat(100), "b.txt": "b".repeat(100) };
/** Publishes the two texts as uploads. The page goes inline. */
async function publishTexts() {
  const input = {
    files: {
      "index.html": "<h1>One</h1>",
      "a.txt": await staged(texts["a.txt"]),
      "b.txt": await staged(texts["b.txt"]),
    },
    retry_key: crypto.randomUUID(),
  };
  await send(await (await post(input)).json(), texts);
  const ready = await (await post(input)).json();
  expect(ready.status).toBe("ready");
  return {
    input,
    ready,
    update: {
      id: ready.id,
      write_token: ready.write_token,
      expected_version: 1,
    },
  };
}

beforeAll(async () => {
  for (const name of Object.keys(migrations).sort())
    for (const statement of migrations[name].split(";"))
      if (statement.replace(/--.*/g, "").trim())
        await env.DB.prepare(statement).run();
});
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM rate_buckets").run();
  calls = [];
});

test("a new Plop with inline files makes three D1 calls", async () => {
  const response = await post({ files: { "index.html": "<h1>Hi</h1>" } });
  expect(response.status).toBe(200);
  expect(calls).toEqual(["d1", "d1", "put", "d1"]);
});

test("a new Plop checks its uploads with a list and only at the commit", async () => {
  const input = {
    files: {
      "a.txt": await staged(texts["a.txt"]),
      "b.txt": await staged(texts["b.txt"]),
    },
    entry: "a.txt",
    retry_key: crypto.randomUUID(),
  };
  const plan = await (await post(input)).json();
  expect(plan.uploads).toHaveLength(2);
  expect(calls.filter((c) => c !== "d1")).toEqual([]);
  // One missing file: the list finds the other one.
  await send({ uploads: plan.uploads.slice(0, 1) }, texts);
  const partial = await (await post(input)).json();
  expect(partial.uploads).toEqual(plan.uploads.slice(1));
  await send(partial, texts);
  calls = [];
  const ready = await (await post(input)).json();
  expect(ready.status).toBe("ready");
  expect(count("head")).toBe(0);
  // Two stored files, one on each page.
  expect(count("list")).toBe(2);
});

test("an update checks only the files that the current version lacks", async () => {
  const { input, update } = await publishTexts();
  calls = [];
  const same = await (
    await post({ ...update, files: { ...input.files, "index.html": "Two" } })
  ).json();
  expect(same).toMatchObject({ status: "ready", version: 2 });
  expect(count("head") + count("list")).toBe(0);

  const changed = "c".repeat(100);
  const next = {
    ...update,
    expected_version: 2,
    retry_key: crypto.randomUUID(),
    files: { ...input.files, "b.txt": await staged(changed) },
  };
  const plan = await (await post(next)).json();
  expect(plan.uploads.map((u: { path: string }) => u.path)).toEqual(["b.txt"]);
  await send(plan, { "b.txt": changed });
  expect(await (await post(next)).json()).toMatchObject({ version: 3 });
});

test("a commit after the tickets expire uses the stored files", async () => {
  const input = {
    files: { "a.txt": await staged(texts["a.txt"]) },
    retry_key: crypto.randomUUID(),
  };
  await send(await (await post(input)).json(), texts);
  await env.DB.prepare("UPDATE uploads SET expires=1").run();
  expect(await (await post(input)).json()).toMatchObject({ status: "ready" });
});

test("a wrong size for a stored digest is not accepted", async () => {
  const { input, update } = await publishTexts();
  const wrong = { ...input.files["a.txt"], size: 5 };
  const response = await post({
    ...update,
    files: { ...input.files, "a.txt": wrong },
  });
  expect(response.status).toBe(202);
  expect((await response.json()).uploads).toHaveLength(1);
});

test("a retry key of an expired Plop publishes readable files", async () => {
  const { input, ready } = await publishTexts();
  await env.DB.prepare("UPDATE plops SET expires=1 WHERE id=?")
    .bind(ready.id)
    .run();
  const plan = await (await post(input)).json();
  expect(plan.uploads).toHaveLength(2);
  await send(plan, texts);
  const again = await (await post(input)).json();
  expect(again).toMatchObject({ status: "ready", id: ready.id, version: 1 });
  const files = (await env.FILES.list({ prefix: ready.id + "/" })).objects;
  expect(files.map((o) => o.key.split("/")[1]).sort()).toEqual(
    again.files.map((f: { digest: string }) => f.digest).sort(),
  );
  expect((await read(again.url + ".json")).status).toBe(200);
});

test("a failed notification does not fail a committed update", async () => {
  const { update } = await publishTexts();
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const broken = {
      ...counting,
      ROOM: {
        getByName: () => ({
          notify: () => Promise.reject(new Error("Room test failure")),
        }),
      },
    } as unknown as Env;
    const response = await post({ ...update, files: { a: "2" } }, broken);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ version: 2 });
    await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    expect(errors.mock.calls[0][0]).toBe("Notify failed:");
  } finally {
    errors.mockRestore();
  }
});

test("page events have a limit for each network", async () => {
  const points: unknown[] = [];
  const recorded = {
    ...counting,
    METRICS: { writeDataPoint: (point: unknown) => points.push(point) },
  } as unknown as Env;
  const event = { event: "open", page: "/csv-viewer" };
  for (let i = 0; i < 60; i++)
    expect((await post(event, recorded, "/v1/count")).status).toBe(204);
  const over = await post(event, recorded, "/v1/count");
  expect(over.status).toBe(429);
  expect((await over.json()).code).toBe("limited");
  expect(points).toHaveLength(60);
});
