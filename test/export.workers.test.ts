// ABOUTME: Checks the export of a Plop and of an account: who may export,
// ABOUTME: what the archive holds, what it never holds, and its limits.
import { env, SELF } from "cloudflare:test";
import { beforeAll, beforeEach, expect, test } from "vitest";
import { agent, session, type Plan } from "./account-fake";
import { sessionCookie } from "../src/core/account";
import { accounts } from "../src/handlers/account";
import { grant } from "../src/handlers/keep";
import { exportAll } from "../src/handlers/export";
import { purge } from "../src/handlers/publish";
import type { Env } from "../src/index";
import { route } from "../src/routes";
import { zipBytes } from "../src/core/zip";
import { migrate } from "./migrate";
import { signedIn, root } from "./signin";
import { opened } from "./zip";

type Answer = Record<string, unknown>;
/** The answer of a publish. */
type Made = Answer & { id: string; write_token?: string; url: string };
const read = async (res: Response) => (await res.json()) as Answer;
const post = (body: unknown, path = "/v1/export") =>
  SELF.fetch(root + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const get = (path: string, cookie?: string) =>
  SELF.fetch(root + path, {
    headers: cookie ? { Cookie: cookie } : {},
    redirect: "manual",
  });
const control = (call: string, body: object) =>
  env.ACCOUNT!.fetch("https://account.internal/v1/" + call, {
    method: "POST",
    body: JSON.stringify(body),
  });
/** Sets the plan of an account in the stand-in. `details` completes the plan. */
const plan = (a: string, p: Plan, details?: object) =>
  control("__plan", { account: a, plan: p, ...(details && { details }) });
const slugOf = (made: Made) => new URL(made.url).pathname.slice(1);
const decode = new TextDecoder();
const text = (bytes: Uint8Array) => decode.decode(bytes);
const publish = (body: unknown) => post(body, "/v1/publish").then(read);
/** A Plop with one file, made by an anonymous creator. */
const simple = (content = "<h1>Hi</h1>") =>
  publish({ files: { "index.html": content } }) as Promise<Made>;
/** The manifest of the only version of a Plop. */
const manifestOf = async (id: string) =>
  (await env.DB.prepare(
    "SELECT manifest FROM plop_versions WHERE id=? AND version=1",
  )
    .bind(id)
    .first<{ manifest: string }>())!.manifest;
const setManifest = (id: string, manifest: unknown) =>
  env.DB.prepare("UPDATE plop_versions SET manifest=? WHERE id=? AND version=1")
    .bind(JSON.stringify(manifest), id)
    .run();
/** Removes the stored files of a Plop. */
const dropFiles = async (id: string, manifest: string) => {
  const keys = (JSON.parse(manifest) as { digest: string }[]).map(
    (a) => id + "/" + a.digest,
  );
  await env.FILES.delete(keys);
};

/** Signs in as `a` once. The sign-in code of an account works once. */
const sessions = new Map<string, Promise<string>>();
const browser = (a: string) => {
  let cookie = sessions.get(a);
  if (!cookie) sessions.set(a, (cookie = signedIn(a)));
  return cookie!;
};

// A recorder takes the place of the Analytics Engine binding.
type Point = { indexes: string[]; blobs: string[]; doubles: number[] };
let points: Point[] = [];
const recorded = {
  ...env,
  METRICS: { writeDataPoint: (point: Point) => points.push(point) },
} as unknown as Env;
const send = (body: unknown) =>
  route(
    new Request(root + "/v1/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    recorded,
  );

beforeAll(migrate);
// Each test starts inside the limits of its network.
beforeEach(() => env.DB.prepare("DELETE FROM rate_buckets").run());

test("the write token exports every version with its files, and no credential", async () => {
  const clip = new Uint8Array(4096).map((_, i) => i % 251);
  const digest = async (data: Uint8Array | string) =>
    [
      ...new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          typeof data === "string" ? new TextEncoder().encode(data) : data,
        ),
      ),
    ]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  // A staged file stores its bytes once. An empty file stores none.
  const input = {
    files: {
      "index.html": "<h1>One</h1>",
      "clip.mp4": { sha256: await digest(clip), size: clip.length },
      "empty.txt": "",
    },
    title: "Dunes",
    retry_key: crypto.randomUUID(),
  };
  const pending = await post(input, "/v1/publish").then(read);
  const put = (body: Uint8Array) =>
    SELF.fetch(String((pending.uploads as { url: string }[])[0]!.url), {
      method: "PUT",
      body,
    });
  expect((await put(clip)).status).toBe(200);
  const made = (await post(input, "/v1/publish").then(read)) as Made;
  const next = await post(
    {
      id: made.id,
      write_token: made.write_token,
      expected_version: 1,
      files: { "index.html": "<h1>Two</h1>", "about.md": "# Dunes" },
    },
    "/v1/publish",
  ).then(read);
  expect(next.status).toBe("ready");
  const res = await post({ id: made.id, write_token: made.write_token });
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Type")).toBe("application/zip");
  expect(res.headers.get("Content-Disposition")).toBe(
    `attachment; filename="${slugOf(made)}.zip"`,
  );
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  const zip = new Uint8Array(await res.arrayBuffer());
  const all = text(zip);
  // The archive holds the files as they were, at the path and the version
  // of each one.
  const files = opened(zip);
  expect(files.map((f) => f.name)).toEqual([
    "manifest.json",
    "v/1/clip.mp4",
    "v/1/empty.txt",
    "v/1/index.html",
    "v/2/about.md",
    "v/2/index.html",
  ]);
  const at = (name: string) => text(files.find((f) => f.name === name)!.bytes);
  expect(files.find((f) => f.name === "v/1/clip.mp4")!.bytes).toEqual(clip);
  expect(at("v/1/empty.txt")).toBe("");
  expect(at("v/1/index.html")).toBe("<h1>One</h1>");
  expect(at("v/2/index.html")).toBe("<h1>Two</h1>");
  expect(at("v/2/about.md")).toBe("# Dunes");
  const manifest = JSON.parse(at("manifest.json"));
  expect(manifest.format).toBe("ploplet-export/1");
  expect(manifest.account).toBeNull();
  expect(manifest.plops).toHaveLength(1);
  const [record] = manifest.plops;
  expect(record).toMatchObject({
    id: made.id,
    slug: slugOf(made),
    url: made.url,
    title: "Dunes",
    version: 2,
    retention: "temporary",
    expires_at: made.expires_at,
  });
  expect(Date.parse(record.created)).toBeGreaterThan(Date.now() - 60000);
  expect(Date.parse(manifest.exported_at)).toBeGreaterThan(Date.now() - 60000);
  expect(record.versions).toEqual([
    expect.objectContaining({
      version: 1,
      title: "Dunes",
      entry: "index.html",
      committed: expect.any(String),
      files: [
        {
          path: "clip.mp4",
          sha256: await digest(clip),
          size: 4096,
          zip: "v/1/clip.mp4",
        },
        {
          path: "empty.txt",
          sha256: await digest(""),
          size: 0,
          zip: "v/1/empty.txt",
        },
        {
          path: "index.html",
          sha256: await digest("<h1>One</h1>"),
          size: 12,
          zip: "v/1/index.html",
        },
      ],
    }),
    expect.objectContaining({
      version: 2,
      title: "Dunes",
      files: [
        {
          path: "about.md",
          sha256: await digest("# Dunes"),
          size: 7,
          zip: "v/2/about.md",
        },
        {
          path: "index.html",
          sha256: await digest("<h1>Two</h1>"),
          size: 12,
          zip: "v/2/index.html",
        },
      ],
    }),
  ]);
  // The archive holds no credential, and no field of the tables that holds one.
  expect(all).not.toContain(made.write_token!);
  expect(all).not.toContain("plp_w_");
  expect(all).not.toContain("write_hash");
  expect(Object.keys(record).sort()).toEqual([
    "created",
    "expires_at",
    "id",
    "retention",
    "slug",
    "title",
    "updated",
    "url",
    "version",
    "versions",
  ]);
});

test("only the owner exports. The public, another account and an expired Plop get nothing", async () => {
  const made = await simple();
  const ask = { id: made.id };
  for (const write_token of [
    undefined,
    "plp_w_" + "0".repeat(64),
    agent("bystander"),
  ]) {
    const res = await post({ ...ask, write_token });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      code: "not_found",
      message: "Resource unavailable.",
      next_action: "Check the request against the skill and try again.",
      docs_url: "/SKILL.md",
    });
  }
  // The public link alone gives no archive.
  const path = `/dashboard/plops/${made.id}/export`;
  const out = await get(path);
  expect(out.status).toBe(303);
  expect(out.headers.get("Location")).toBe(
    root + "/login?next=" + encodeURIComponent(path),
  );
  const other = await browser("bystander");
  expect((await get(path, other)).status).toBe(404);
  // An account without Plops gets an archive with no Plop in it.
  const empty = await get("/dashboard/export", other);
  expect(empty.status).toBe(200);
  const files = opened(new Uint8Array(await empty.arrayBuffer()));
  expect(files.map((f) => f.name)).toEqual(["manifest.json"]);
  expect(JSON.parse(text(files[0]!.bytes))).toMatchObject({
    account: { id: "bystander" },
    plops: [],
  });
  // An expired Plop is gone, before and after its cleanup.
  await env.DB.prepare("UPDATE plops SET expires=? WHERE id=?")
    .bind(Date.now() - 60000, made.id)
    .run();
  expect((await post({ ...ask, write_token: made.write_token })).status).toBe(
    404,
  );
  await purge(env, made.id, Date.now());
  expect((await post({ ...ask, write_token: made.write_token })).status).toBe(
    404,
  );
});

test("an update key and the account export a kept Plop, with any plan", async () => {
  await plan("keyholder", "active");
  const made = (await publish({
    files: { "index.html": "<h1>Kept</h1>" },
    write_token: agent("keyholder"),
  })) as Made;
  expect(made.retention).toBe("permanent");
  // A kept Plop has no write token.
  expect(made.write_token).toBeUndefined();
  const key = await grant(env, made.id);
  const ask = (write_token: string) => post({ id: made.id, write_token });
  const own = () => agent("keyholder");
  expect((await ask(key!)).status).toBe(200);
  expect((await ask(own())).status).toBe(200);
  // An agent credential that lacks the right operation gives nothing.
  expect((await ask(agent("keyholder", ["update"]))).status).toBe(404);
  // The plan ended, or is not known. The account still owns what it paid for.
  for (const state of ["free", "unknown"] as const) {
    await plan("keyholder", state);
    expect((await ask(key!)).status).toBe(200);
    expect((await ask(own())).status).toBe(200);
  }
});

test("the dashboard exports one Plop and every Plop, with the account and its plan history", async () => {
  const history = [
    {
      at: 1795000000000,
      event: "subscribed",
      state: "active",
      price: "annual",
      start: 1795000000000,
      end: 1826536000000,
    },
    {
      at: 1796000000000,
      event: "cancelled",
      state: "active",
      price: "annual",
      start: 1795000000000,
      end: 1826536000000,
    },
  ];
  await plan("archivist", "active", { history });
  const mine = (title: string) =>
    publish({
      files: { "index.html": `<h1>${title}</h1>` },
      title,
      write_token: agent("archivist"),
    }) as Promise<Made>;
  const first = await mine("One");
  const second = await mine("Two");
  // A locked Plop is in the export, and export needs no plan that pays.
  await env.DB.prepare("UPDATE plops SET lock=? WHERE id=?")
    .bind('{"h":"x"}', first.id)
    .run();
  await plan("archivist", "free", { history });
  const cookie = await browser("archivist");
  const one = await get(`/dashboard/plops/${second.id}/export`, cookie);
  expect(one.status).toBe(200);
  expect(one.headers.get("Content-Disposition")).toBe(
    `attachment; filename="${slugOf(second)}.zip"`,
  );
  expect(one.headers.getSetCookie().join("; ")).toContain("ploplet_session=");
  const single = opened(new Uint8Array(await one.arrayBuffer()));
  expect(single.map((f) => f.name)).toEqual([
    "manifest.json",
    "v/1/index.html",
  ]);
  const all = await get("/dashboard/export", cookie);
  expect(all.status).toBe(200);
  expect(all.headers.get("Content-Disposition")).toMatch(
    /^attachment; filename="ploplet-\d{4}-\d{2}-\d{2}\.zip"$/,
  );
  expect(all.headers.get("Referrer-Policy")).toBe("no-referrer");
  const files = opened(new Uint8Array(await all.arrayBuffer()));
  expect(files.map((f) => f.name)).toEqual([
    "manifest.json",
    `${slugOf(second)}/v/1/index.html`,
    `${slugOf(first)}/v/1/index.html`,
  ]);
  expect(text(files[2]!.bytes)).toBe("<h1>One</h1>");
  const manifest = JSON.parse(text(files[0]!.bytes));
  expect(manifest.account).toMatchObject({
    id: "archivist",
    plan: { state: "free", history },
  });
  expect(
    manifest.plops.map(
      (p: { slug: string; title: string; retention: string }) => [
        p.slug,
        p.title,
        p.retention,
      ],
    ),
  ).toEqual([
    [slugOf(second), "Two", "permanent"],
    [slugOf(first), "One", "permanent"],
  ]);
  // A browser whose account ended signs in again, and gets no archive. Its
  // last answer from the account Worker is six minutes old.
  await plan("archivist", "revoked");
  const stale = {
    sid: session("archivist"),
    acct: "archivist",
    exp: Date.now() + 86400000,
    chk: Date.now() - 6 * 60000,
  };
  const ended = await route(
    new Request(root + "/dashboard/export", {
      headers: { Cookie: await sessionCookie(accounts(env)!, stale, false) },
    }),
    env,
  );
  expect(ended.status).toBe(303);
  expect(ended.headers.get("Location")).toBe(
    root + "/login?next=%2Fdashboard%2Fexport",
  );
  // A fresh answer stands for five minutes.
  expect((await get("/dashboard/export", cookie)).status).toBe(200);
  await plan("archivist", "free", { history });
});

test("a large account exports each Plop, and reads each file one time", async () => {
  // Workers Paid lets one request read storage 10,000 times. A Plop costs
  // one read for its versions, and each file of each version one read.
  const content = new TextEncoder().encode("<h1>Large</h1>");
  const digest = [
    ...new Uint8Array(await crypto.subtle.digest("SHA-256", content)),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const manifest = JSON.stringify([
    { path: "index.html", digest, size: content.length },
  ]);
  const base = Date.now() - 86400000;
  const owner = "collector";
  const made: string[] = [];
  const rows = [];
  // One hundred Plops with two versions each go straight into the tables.
  for (let i = 0; i < 100; i++) {
    const id = crypto.randomUUID();
    const slug = `large-${String(i).padStart(3, "0")}`;
    made.push(slug);
    rows.push(
      env.DB.prepare(
        "INSERT INTO plops (id,write_hash,expires,slug,created,updated,owner,permanent) VALUES (?,?,0,?,?,?, ?,1)",
      ).bind(id, "unmatched", slug, base + i, base + i, owner),
    );
    for (const version of [1, 2])
      rows.push(
        env.DB.prepare(
          "INSERT INTO plop_versions (id,version,title,entry,manifest,retry_hash,committed) VALUES (?,?,?,?,?,?,?)",
        ).bind(
          id,
          version,
          slug,
          "index.html",
          manifest,
          id + version,
          base + i,
        ),
      );
    await env.FILES.put(id + "/" + digest, content);
  }
  await env.DB.batch(rows);
  let reads = 0;
  const counted = {
    ...env,
    FILES: {
      get(key: string) {
        reads++;
        return env.FILES.get(key);
      },
    },
  } as unknown as Env;
  const res = await exportAll(
    counted,
    "n",
    owner,
    { id: owner },
    async () => {},
  );
  expect(res.status).toBe(200);
  const files = opened(new Uint8Array(await res.arrayBuffer()));
  // The Plops stand in the order of the dashboard: the latest change first.
  expect(files.slice(1).map((f) => f.name)).toEqual(
    made
      .toReversed()
      .flatMap((slug) => [`${slug}/v/1/index.html`, `${slug}/v/2/index.html`]),
  );
  expect(reads).toBe(200);
  expect(files.slice(1).every((f) => text(f.bytes) === "<h1>Large</h1>")).toBe(
    true,
  );
  const manifestOfAll = JSON.parse(text(files[0]!.bytes));
  expect(manifestOfAll.plops).toHaveLength(100);
  expect(
    manifestOfAll.plops[0].versions.map((v: { version: number }) => v.version),
  ).toEqual([1, 2]);
});

test("an export above the limit of one archive gets an error before its first byte", async () => {
  const made = await simple();
  const ask = { id: made.id, write_token: made.write_token };
  const tooBig = (manifest: unknown) => setManifest(made.id, manifest);
  // Too many bytes.
  await tooBig([
    { path: "a.txt", digest: "0".repeat(64), size: zipBytes / 2 + 1 },
    { path: "b.txt", digest: "1".repeat(64), size: zipBytes / 2 + 1 },
  ]);
  const res = await post(ask);
  expect(res.status).toBe(413);
  expect(res.headers.get("Content-Type")).toContain("application/json");
  expect(await res.json()).toMatchObject({ code: "export_too_large" });
  // Too many files. One Plop with 9,000 files costs 9,001 reads.
  await tooBig(
    Array.from({ length: 9000 }, (_, i) => ({
      path: `f/${i}.txt`,
      digest: (i % 16).toString(16).repeat(64),
      size: 0,
    })),
  );
  expect((await post(ask)).status).toBe(413);
});

test("the usage event says how an export ended, and nothing private", async () => {
  points = [];
  const made = await simple();
  const ask = { id: made.id, write_token: made.write_token };
  // The reader had the whole archive.
  await (await send(ask)).arrayBuffer();
  await expect.poll(() => points.length).toBe(1);
  // A file is gone from storage. The archive stops, and so does the reader.
  await dropFiles(made.id, await manifestOf(made.id));
  await expect(send(ask).then((res) => res.arrayBuffer())).rejects.toThrow(
    "export_file_missing",
  );
  await expect.poll(() => points.length).toBe(2);
  // The export was too large for one archive.
  await setManifest(made.id, [
    { path: "a.txt", digest: "0".repeat(64), size: zipBytes },
  ]);
  expect((await send(ask)).status).toBe(413);
  await expect.poll(() => points.length).toBe(4);
  // The refused call has its own event, which names no Plop.
  const refused = points.findIndex((p) => p.blobs[0] === "refused");
  expect(points.splice(refused, 1)[0]!.blobs.slice(0, 6)).toEqual([
    "refused",
    "no",
    "export.export_too_large",
    "",
    "",
    "",
  ]);
  // The event names the outcome, the plan and the time. It holds a keyed
  // hash in place of each identifier.
  expect(points.map((p) => p.blobs.slice(0, 4))).toEqual([
    ["export", "ok", "plop", "free"],
    ["export", "no", "incomplete", "free"],
    ["export", "no", "too_large", "free"],
  ]);
  expect(points[0]!.doubles[0]).toBeGreaterThanOrEqual(0);
  expect(points.every((p) => /^[0-9a-f]{32}$/.test(p.blobs[5]!))).toBe(true);
  const held = JSON.stringify(points);
  for (const value of [made.id, made.write_token!, "index.html", "Hi"])
    expect(held).not.toContain(value);
});

test("too many exports from one network stop for an hour", async () => {
  const made = await simple();
  const ask = { id: made.id, write_token: made.write_token };
  for (let i = 0; i < 30; i++) {
    const res = await post(ask);
    expect(res.status).toBe(200);
    // The archive must be read, or the connection stays open.
    await res.arrayBuffer();
  }
  const res = await post(ask);
  expect(res.status).toBe(429);
  expect(res.headers.get("Retry-After")).toMatch(/^\d+$/);
});
