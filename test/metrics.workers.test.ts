// ABOUTME: Tests which requests record a usage event, and what it holds.
// ABOUTME: A recorder takes the place of the Analytics Engine binding.
import { env } from "cloudflare:test";
import { beforeAll, expect, test, vi } from "vitest";
import type { Env } from "../src/index";
import { route } from "../src/routes";

const migrations = import.meta.glob("../migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const root = "http://127.0.0.1:8787";
const ip = "203.0.113.77";
type Point = { indexes: string[]; blobs: string[] };
let points: Point[] = [];
const recorded = {
  ...env,
  METRICS: { writeDataPoint: (point: Point) => points.push(point) },
} as unknown as Env;
const send = async (path: string, body: unknown, agent = "node") =>
  (
    await route(
      new Request(root + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip,
          "User-Agent": agent,
        },
        body: JSON.stringify(body),
      }),
      recorded,
    )
  ).json() as Promise<Record<string, string>>;
const open = (url: string, headers: Record<string, string>) =>
  route(new Request(url, { headers }), recorded);
const events = () => points.map((point) => point.blobs[0]);

beforeAll(async () => {
  for (const name of Object.keys(migrations).sort())
    for (const statement of migrations[name].split(";"))
      if (statement.replace(/--.*/g, "").trim())
        await env.DB.prepare(statement).run();
});

test("records each change once, with codes and no private data", async () => {
  points = [];
  const input = {
    files: { "secret-name.md": "# Private words" },
    title: "Private title",
    retry_key: crypto.randomUUID(),
  };
  const plop = await send("/v1/publish", input);
  await send("/v1/publish", input);
  const key = { id: plop.id, write_token: plop.write_token };
  await send(
    "/v1/publish",
    { ...key, files: { "a.md": "2" }, expected_version: 1 },
    "curl/8",
  );
  await send("/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "ploplet_extend", arguments: key },
  });
  await send("/v1/delete", { ...key, write_token: "wrong" });
  await send("/v1/delete", key);
  expect(events()).toEqual(["create", "update", "extend", "delete"]);
  expect(points.map((point) => point.blobs[3])).toEqual([
    "cli",
    "http",
    "mcp",
    "cli",
  ]);
  expect(new Set(points.map((point) => point.blobs[1])).size).toBe(1);
  expect(new Set(points.map((point) => point.blobs[2])).size).toBe(1);
  const slug = new URL(plop.url).pathname.slice(1);
  for (const value of [ip, slug, plop.id, plop.write_token, "rivate", "secret"])
    expect(JSON.stringify(points)).not.toContain(value);
});

test("counts a view only when a browser opens the page", async () => {
  const plop = await send("/v1/publish", { files: { "a.md": "hi" } });
  points = [];
  await open(plop.url, {});
  await open(plop.url + ".json", { "Sec-Fetch-Dest": "document" });
  await open(plop.url, { Accept: "text/markdown" });
  expect(points).toEqual([]);
  const headers = { "Sec-Fetch-Dest": "document", "CF-Connecting-IP": ip };
  expect((await open(plop.url, headers)).status).toBe(200);
  expect(events()).toEqual(["view"]);
  // The event says nothing about the reader.
  expect(points[0].blobs[1]).toBe("");
  expect(points[0].indexes).toEqual([points[0].blobs[2]]);
});

test("adds each browser view to the total of its Plop only", async () => {
  const total = (id: string) =>
    env.DB.prepare("SELECT views FROM plops WHERE id=?")
      .bind(id)
      .first<number>("views");
  const plop = await send("/v1/publish", { files: { "a.md": "hi" } });
  const other = await send("/v1/publish", { files: { "b.md": "hi" } });
  expect(await total(plop.id)).toBe(0);
  const headers = { "Sec-Fetch-Dest": "document" };
  await open(plop.url, {});
  await open(plop.url + ".json", headers);
  await open(plop.url, headers);
  await open(plop.url, headers);
  await expect.poll(() => total(plop.id)).toBe(2);
  // An update keeps the total.
  await send("/v1/publish", {
    id: plop.id,
    write_token: plop.write_token,
    files: { "a.md": "2" },
    expected_version: 1,
  });
  expect(await total(plop.id)).toBe(2);
  expect(await total(other.id)).toBe(0);
});

test("a failed view count does not fail the page", async () => {
  const plop = await send("/v1/publish", { files: { "a.md": "hi" } });
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const DB = {
    prepare(sql: string) {
      if (sql.startsWith("UPDATE plops SET views"))
        return {
          bind: () => ({ run: () => Promise.reject(new Error("D1 is busy")) }),
        };
      return env.DB.prepare(sql);
    },
    batch: env.DB.batch.bind(env.DB),
  };
  const response = await route(
    new Request(plop.url, { headers: { "Sec-Fetch-Dest": "document" } }),
    { ...recorded, DB } as unknown as Env,
  );
  expect(response.status).toBe(200);
  await expect.poll(() => logged.mock.calls.length).toBe(1);
  expect(logged.mock.calls[0][0]).toBe("View count failed:");
  logged.mockRestore();
});

test("a metrics failure does not fail the request", async () => {
  const broken = {
    ...env,
    METRICS: {
      writeDataPoint() {
        throw new Error("Metrics test failure");
      },
    },
  } as unknown as Env;
  const response = await route(
    new Request(root + "/v1/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files: { "a.md": "hi" } }),
    }),
    broken,
  );
  expect(response.status).toBe(200);
});

test("a use case page counts an action with its address only", async () => {
  const act = (body: unknown, origin = root) =>
    route(
      new Request(root + "/v1/count", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip,
          Origin: origin,
        },
        body: JSON.stringify(body),
      }),
      recorded,
    );
  points = [];
  const open = { event: "open", page: "/csv-viewer", name: "salaries.csv" };
  expect((await act(open)).status).toBe(204);
  expect(points).toEqual([
    { indexes: ["/csv-viewer"], blobs: ["open", "", "", "/csv-viewer"] },
  ]);
  for (const bad of [
    { event: "create", page: "/csv-viewer" },
    { event: "open", page: "/salaries.csv" },
    { event: "open", page: "toString" },
    {},
  ])
    expect((await act(bad)).status).toBe(400);
  expect((await act(open, "https://example.com")).status).toBe(404);
  expect(points).toHaveLength(1);
});

test("a link from the browser viewer counts as web", async () => {
  points = [];
  const response = await route(
    new Request(root + "/v1/publish", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0",
        Origin: root,
      },
      body: JSON.stringify({ files: { "a.csv": "a,b\n1,2\n" } }),
    }),
    recorded,
  );
  expect(response.status).toBe(200);
  expect(points[0].blobs[3]).toBe("web");
});
