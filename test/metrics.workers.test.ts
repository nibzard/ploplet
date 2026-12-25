// ABOUTME: Tests which requests record a usage event, and what it holds.
// ABOUTME: A recorder takes the place of the Analytics Engine binding.
import { env } from "cloudflare:test";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import worker, { type Env } from "../src/index";
import { route } from "../src/routes";
import { migrate } from "./migrate";

const root = "http://127.0.0.1:8787";
const ip = "203.0.113.77";
type Point = { indexes: string[]; blobs: string[]; doubles?: number[] };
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

beforeAll(migrate);
// Each test starts inside the limits of its network.
beforeEach(() => env.DB.prepare("DELETE FROM rate_buckets").run());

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
  // The delete with a wrong token changed nothing. It has its own event.
  expect(events()).toEqual(["create", "update", "extend", "refused", "delete"]);
  const refused = points.splice(3, 1);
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
    expect(JSON.stringify([points, refused])).not.toContain(value);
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

test("a publish records its plan, size range, version and duration", async () => {
  points = [];
  const plop = await send("/v1/publish", { files: { "a.md": "hi" } });
  await send("/v1/publish", {
    id: plop.id,
    write_token: plop.write_token,
    expected_version: 1,
    files: { "a.md": "x".repeat(30000), "b.txt": "y".repeat(700) },
  });
  expect(points.map((point) => point.blobs.slice(4))).toEqual([
    ["free", "30 KiB"],
    ["free", "30 KiB"],
  ]);
  expect(points.map((point) => point.doubles![1])).toEqual([1, 2]);
  for (const point of points)
    expect(point.doubles![0]).toBeGreaterThanOrEqual(0);
});

test("a refused call records its action and code, and no value of the request", async () => {
  points = [];
  const plop = await send("/v1/publish", { files: { "a.md": "hi" } });
  const key = { id: plop.id, write_token: plop.write_token };
  const answers = [
    await send("/v1/publish", { files: {} }),
    await send("/v1/publish", {
      ...key,
      files: { "a.md": "2" },
      expected_version: 9,
    }),
    await send("/v1/extend", { ...key, write_token: "plp_w_secret" }),
    await send("/v1/delete", {}),
    await send("/v1/claim", {}),
    await send("/v1/export", {}),
  ];
  expect(answers[1]).toMatchObject({ code: "stale", current_version: 1 });
  const refused = points.filter((point) => point.blobs[0] === "refused");
  expect(refused.map((point) => point.blobs.slice(1))).toEqual(
    [
      "publish." + answers[0].code,
      "publish.stale",
      "extend.not_found",
      "delete.not_found",
      "claim.not_found",
      "export.not_found",
    ].map((code) => ["no", code, "", "", "", "cli"]),
  );
  expect(JSON.stringify(refused)).not.toContain(plop.id);
  expect(JSON.stringify(points)).not.toContain("plp_w_");
});

test("the price list counts a selected plan and a visit from a Plop", async () => {
  points = [];
  const select = (page: string) =>
    route(
      new Request(root + "/v1/count", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: root },
        body: JSON.stringify({ event: "plan", page }),
      }),
      recorded,
    );
  expect((await select("single_keep")).status).toBe(204);
  expect((await select("/csv-viewer")).status).toBe(400);
  expect((await open(root + "/?from=plop", {})).status).toBe(200);
  expect((await open(root + "/?from=me@example.com", {})).status).toBe(200);
  expect(points.map((point) => point.blobs)).toEqual([
    ["plan", "", "", "single_keep"],
    ["pricing", "", "", "plop"],
  ]);
});

test("a reservation records its plan and no address", async () => {
  points = [];
  const email = "reader@example.com";
  const closed = await send("/v1/waitlist", { email, plan: "single_keep" });
  expect(closed.code).toBe("unavailable");
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    sent.push(String(init.body));
    return Response.json({ id: "mail" });
  });
  const mailing = {
    ...recorded,
    RESEND_API_KEY: "key",
    RESEND_FROM: "Ploplet <a@b.c>",
  } as unknown as Env;
  const ask = (path: string, body: object) =>
    route(
      new Request(root + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "node" },
        body: JSON.stringify(body),
      }),
      mailing,
    );
  await ask("/v1/waitlist", { email, plan: "single_keep" });
  const token = sent[0].match(/waitlist#([\w.-]+)/)![1];
  expect((await ask("/v1/waitlist/confirm", { token })).status).toBe(200);
  vi.unstubAllGlobals();
  expect(points.map((point) => point.blobs.slice(0, 4))).toEqual([
    ["refused", "no", "waitlist.unavailable", ""],
    ["waitlist", "ok", "asked", "single_keep"],
    ["waitlist", "ok", "confirmed", "single_keep"],
  ]);
  expect(JSON.stringify(points)).not.toMatch(/reader|example|@/);
});

test("the cleanup job records what it deleted, and a step that failed", async () => {
  const plop = await send("/v1/publish", { files: { "a.md": "hi" } });
  await env.DB.prepare("UPDATE plops SET expires=1 WHERE id=?")
    .bind(plop.id)
    .run();
  points = [];
  await worker.scheduled({} as ScheduledController, recorded);
  const cleaned = points.filter((point) => point.blobs[0] === "cleanup");
  expect(cleaned.map((point) => point.blobs.slice(1, 3))).toEqual([
    ["ok", "expired"],
  ]);
  expect(cleaned[0].doubles![1]).toBeGreaterThanOrEqual(1);
  points = [];
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const broken = {
    ...recorded,
    FILES: {
      list() {
        throw new Error("R2 test failure");
      },
    },
  } as unknown as Env;
  // The other steps ran, and the run still fails for Cloudflare.
  await expect(
    worker.scheduled({} as ScheduledController, broken),
  ).rejects.toThrow("R2 test failure");
  expect(quiet).toHaveBeenCalledWith(
    "Cleanup failed:",
    "orphans",
    expect.any(Error),
  );
  quiet.mockRestore();
  expect(points.map((point) => point.blobs.slice(0, 3))).toEqual([
    ["cleanup", "ok", "expired"],
    ["cleanup", "no", "orphans"],
  ]);
});
