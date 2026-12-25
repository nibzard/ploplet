import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test, vi } from "vitest";
import { newSlug } from "../src/core/links";

vi.setConfig({ testTimeout: 30000 });

const cliDir = fileURLToPath(new URL("../cli/", import.meta.url));
const cli = cliDir + "ploplet.mjs";
const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const hex = (digit: string) => digit.repeat(64);
const bytes = (text: string) => Buffer.from(text, "utf8");
/** The next step that the local server gives with each error. */
const next = "Check the request against the skill and try again.";

type Data = { [key: string]: unknown };
type Stored = { path: string; digest: string; size: number };
type Call = {
  method: string;
  path: string;
  body: Data;
  bytes?: Buffer;
  /** The JSON that the server sent. */
  sent?: unknown;
};
type Upload = { path: string; size: number; url: string };
type Result = { code: number | null; out: string; err: string };
type Plop = {
  id: string;
  key: string;
  slug: string;
  token: string;
  expires: number;
  created: number;
  version: number;
  files: Stored[];
  uploads: Map<string, Buffer>;
  result?: { key: string; data: Data };
};
/** Hooks that make the local server fail in the ways that a server can. */
type Fault = {
  /** A server from before the verify address existed. */
  omitVerifyUrl?: boolean;
  verifyUrl?: string;
  verifyStatus?: number;
  listed?: (meta: Data) => unknown;
  pending?: (uploads: Upload[]) => unknown;
  /** Answers one path with a fixed status and body. A string body is raw. */
  answer?: (path: string) => [number, unknown] | null;
  /** Closes the connection before the server reads the next publish. */
  dropRequest?: boolean;
  /** Commits the next publish, but closes the connection before the answer. */
  loseAnswer?: boolean;
  /** Closes the connection of the next file list reads. */
  dropGets?: number;
  /** Closes the connection of the next uploads. */
  dropUploads?: number;
  /** Waits this many milliseconds before the answer of each upload. */
  uploadDelay?: number;
  /** Runs after the server commits a version and before it answers. */
  onReady?: (ready: Data) => Promise<void> | void;
};

const data = (value: unknown): Data =>
  typeof value === "object" && value !== null ? (value as Data) : {};

/**
 * Scratch folders, a local copy of the publish contract, and a way to run
 * the command against it.
 */
async function setup() {
  const base = await mkdtemp(join(tmpdir(), "ploplet-cli-"));
  onTestFinished(() => rm(base, { recursive: true, force: true }));
  const home = join(base, "credentials");
  const work = join(base, "work");
  await mkdir(work);
  const plops = new Map<string, Plop>();
  const tickets = new Map<
    string,
    { id: string; digest: string; size: number }
  >();
  const calls: Call[] = [];
  const fault: Fault = {};
  const uploading = { now: 0, most: 0 };
  let root = "";
  const refuse = (code: string, message: string): Data => ({
    code,
    message,
    next_action: next,
    docs_url: "/SKILL.md",
  });

  function publish(input: Data): [number, unknown] {
    const key = String(input.retry_key);
    if (!/^[a-zA-Z0-9_-]{32,128}$/.test(key))
      return [
        400,
        refuse("invalid_key", "Use a private random UUID as retry_key."),
      ];
    const updating = input.id !== undefined;
    let plop = updating
      ? plops.get(String(input.id))
      : [...plops.values()].find((p) => p.key === key);
    // The same retry key returns the same committed result.
    if (plop?.result?.key === key) return [200, plop.result.data];
    if (updating) {
      if (!plop || input.write_token !== plop.token)
        return [404, refuse("not_found", "Resource unavailable.")];
      if (plop.version !== input.expected_version)
        return [409, refuse("stale", "Expected version does not match.")];
    }
    if (!plop) {
      // The id derives from the retry key, as on the server.
      const h = sha256(Buffer.from("id:" + key));
      const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
      plop = {
        id,
        key,
        slug: newSlug(),
        token: "plp_w_" + sha256(Buffer.from("write:" + key)),
        expires: Date.now() + 72 * 3600000,
        created: Date.now(),
        version: 0,
        files: [],
        uploads: new Map(),
      };
      plops.set(id, plop);
    }
    const current = plop;
    const files: Stored[] = [];
    const pending: Upload[] = [];
    for (const [path, file] of Object.entries(data(input.files))) {
      const form = data(file);
      const content =
        typeof file === "string"
          ? Buffer.from(file, "utf8")
          : typeof form.base64 === "string"
            ? Buffer.from(form.base64, "base64")
            : undefined;
      if (content) {
        files.push({ path, digest: sha256(content), size: content.length });
        continue;
      }
      const digest = String(form.sha256);
      const size = Number(form.size);
      files.push({ path, digest, size });
      if (!current.uploads.has(digest)) {
        const ticket = sha256(Buffer.from(`upload:${key}:${digest}`));
        tickets.set(ticket, { id: current.id, digest, size });
        pending.push({ path, size, url: `${root}/v1/uploads/${ticket}` });
      }
    }
    files.sort((a, b) => (a.path < b.path ? -1 : 1));
    if (pending.length)
      return [
        202,
        {
          status: "pending",
          code: "upload_required",
          message: `Upload ${pending.length} file${pending.length === 1 ? "" : "s"}, then repeat this request.`,
          next_action:
            "PUT the raw bytes of each file to its url. Then send this request again with the same retry_key.",
          retry_key: key,
          uploads: fault.pending ? fault.pending(pending) : pending,
        },
      ];
    current.version++;
    current.files = files;
    const url = `${root}/${current.slug}`;
    const ready: Data = {
      status: "ready",
      id: current.id,
      title: "index.html",
      url,
      ...(fault.omitVerifyUrl
        ? {}
        : { verify_url: fault.verifyUrl ?? `${url}.json` }),
      version: current.version,
      expires_at: new Date(current.expires).toISOString(),
      // An update repeats no token.
      ...(updating ? {} : { write_token: current.token }),
      files,
    };
    current.result = { key, data: ready };
    return [200, ready];
  }

  /** The extend contract: 72 hours from now, at most 30 days in all. */
  function extend(input: Data): [number, unknown] {
    const plop = plops.get(String(input.id));
    if (!plop || input.write_token !== plop.token || plop.expires <= Date.now())
      return [404, refuse("not_found", "Resource unavailable.")];
    const limit = plop.created + 30 * 86400000;
    const expires = Math.min(Date.now() + 72 * 3600000, limit);
    const dates = {
      expires_at: new Date(plop.expires).toISOString(),
      max_expires_at: new Date(limit).toISOString(),
    };
    if (expires <= plop.expires)
      return [
        409,
        {
          ...refuse(
            "max_lifetime",
            "This Plop already lives as long as it can. A Plop expires at most 30 days after its first publish.",
          ),
          ...dates,
        },
      ];
    plop.expires = expires;
    return [
      200,
      {
        status: "ready",
        id: plop.id,
        url: `${root}/${plop.slug}`,
        version: plop.version,
        ...dates,
        expires_at: new Date(expires).toISOString(),
      },
    ];
  }

  const list = (plop: Plop): Data => ({
    id: plop.id,
    version: plop.version,
    title: "index.html",
    entry: "index.html",
    src: `${root}/v/${plop.slug}/${plop.version}/index.html`,
    expires_at: new Date(plop.expires).toISOString(),
    truncated: false,
    files: plop.files,
    untrusted_content: "",
  });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const part of req) chunks.push(Buffer.from(part));
    const body = Buffer.concat(chunks);
    const { pathname } = new URL(req.url ?? "/", root);
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(typeof value === "string" ? value : JSON.stringify(value));
    };
    if (req.method === "GET" && fault.dropGets) {
      fault.dropGets--;
      return req.socket.destroy();
    }
    if (req.method === "PUT" && fault.dropUploads) {
      fault.dropUploads--;
      return req.socket.destroy();
    }
    const forced = fault.answer?.(pathname);
    if (forced) return json(...forced);
    const upload = pathname.match(/^\/v1\/uploads\/([0-9a-f]{64})$/);
    if (req.method === "PUT" && upload) {
      calls.push({ method: "PUT", path: pathname, body: {}, bytes: body });
      if (fault.uploadDelay) {
        uploading.most = Math.max(uploading.most, ++uploading.now);
        await new Promise((done) => setTimeout(done, fault.uploadDelay));
        uploading.now--;
      }
      const row = tickets.get(upload[1]);
      if (!row || body.length !== row.size || sha256(body) !== row.digest)
        return json(
          400,
          refuse("digest_mismatch", "Upload does not match its sha256."),
        );
      plops.get(row.id)!.uploads.set(row.digest, body);
      return json(200, { status: "uploaded", sha256: row.digest });
    }
    if (req.method === "POST" && pathname === "/v1/delete") {
      const input: Data = body.length ? JSON.parse(body.toString("utf8")) : {};
      calls.push({ method: "POST", path: pathname, body: input });
      const plop = plops.get(String(input.id));
      if (!plop || input.write_token !== plop.token)
        return json(404, refuse("not_found", "Resource unavailable."));
      plops.delete(plop.id);
      return json(200, {
        status: "deleted",
        id: plop.id,
        url: `${root}/${plop.slug}`,
      });
    }
    if (req.method === "POST" && pathname === "/v1/extend") {
      const input: Data = body.length ? JSON.parse(body.toString("utf8")) : {};
      calls.push({ method: "POST", path: pathname, body: input });
      return json(...extend(input));
    }
    const posting = req.method === "POST" && pathname === "/v1/publish";
    if (posting && fault.dropRequest) {
      fault.dropRequest = false;
      return req.socket.destroy();
    }
    const input: Data =
      posting && body.length ? JSON.parse(body.toString("utf8")) : {};
    calls.push({ method: req.method ?? "", path: pathname, body: input });
    if (posting) {
      const answer = publish(input);
      if (fault.onReady && answer[0] === 200)
        await fault.onReady(data(answer[1]));
      if (fault.loseAnswer && answer[0] === 200) {
        fault.loseAnswer = false;
        return req.socket.destroy();
      }
      return json(...answer);
    }
    if (req.method === "GET") {
      const plop = [...plops.values()].find(
        (p) => pathname === `/${p.slug}.json`,
      );
      if (plop?.version) {
        const meta = fault.listed ? fault.listed(list(plop)) : list(plop);
        calls.at(-1)!.sent = meta;
        return json(fault.verifyStatus ?? 200, meta);
      }
    }
    json(404, refuse("not_found", "Resource unavailable."));
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      res.writeHead(500);
      res.end(String(e));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  root = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const stop = () =>
    new Promise<void>((done) => {
      server.closeAllConnections();
      server.close(() => done());
    });
  onTestFinished(stop);

  /**
   * Runs the command the way that a user does, against this server. With
   * `merge`, a shell joins the two outputs, as with `2>&1`.
   */
  function run(
    args: string[],
    env: NodeJS.ProcessEnv = {},
    merge = false,
  ): Promise<Result> {
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PLOPLET_URL: root,
      PLOPLET_HOME: home,
    };
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete childEnv[key];
      else childEnv[key] = value;
    }
    // The script is `$0`. The command and its arguments are `$@`.
    const [command, argv] = merge
      ? ["sh", ["-c", '"$0" "$@" 2>&1', process.execPath, cli, ...args]]
      : [process.execPath, [script, ...args]];
    const child = spawn(command, argv, { env: childEnv });
    let out = "";
    let err = "";
    child.stdout
      .setEncoding("utf8")
      .on("data", (chunk: string) => (out += chunk));
    child.stderr
      .setEncoding("utf8")
      .on("data", (chunk: string) => (err += chunk));
    const timer = setTimeout(() => child.kill(), 20000);
    return new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code, out, err });
      });
    });
  }

  let folders = 0;
  let script = cli;
  return {
    base,
    root,
    home,
    work,
    calls,
    fault,
    uploading,
    plops,
    run,
    stop,
    /** The file of the command that `run` starts. `npx` starts a copy. */
    set script(file: string) {
      script = file;
    },
    /** Makes a folder with files and returns its path. */
    async folder(files: Record<string, string | Buffer>) {
      const path = join(work, `report${folders++ || ""}`);
      await mkdir(path, { recursive: true });
      for (const [name, body] of Object.entries(files)) {
        await mkdir(dirname(join(path, name)), { recursive: true });
        await writeFile(join(path, name), body);
      }
      return path;
    },
    /** Reads the ids of the Plops with saved credentials. */
    async ids() {
      return (await readdir(home).catch(() => []))
        .filter((name) => name.endsWith(".json"))
        .map((name) => name.slice(0, -5))
        .sort();
    },
    async record(id: string) {
      return JSON.parse(
        await readFile(join(home, `${id}.json`), "utf8"),
      ) as Data;
    },
    /** Gives the id of the saved Plop with this link. */
    async idOf(url: string) {
      for (const id of await this.ids())
        if ((await this.record(id)).url === url) return id;
      throw Error(`No saved Plop has the link ${url}`);
    },
    async save(id: string, record: Data) {
      await mkdir(home, { recursive: true });
      await writeFile(join(home, `${id}.json`), JSON.stringify(record));
    },
  };
}

type Site = Awaited<ReturnType<typeof setup>>;
const posix = process.platform !== "win32";
const link = (site: Site) =>
  new RegExp(`^${site.root}/[a-z]{3,6}(?:-[a-z]{3,6}){3}\n$`);
const verified = (version: number, files: number) =>
  `✓ ${version === 1 ? "Published" : "Updated"} and verified · ${files} file${files === 1 ? "" : "s"}`;
const expiry = (iso: unknown) =>
  ` · Expires ${String(iso).slice(0, 16).replace("T", " ")} UTC\n\n`;
/** The command as these tests start it. Each hint repeats that command. */
const program = `PLOPLET_URL=ROOT node ${cli}`;
/** The hint for a command of this server. */
const hint = (site: Site, args: string) =>
  program.replace("ROOT", site.root) + ` ${args}`;

test("publishes a folder, checks it and prints only the link", async () => {
  const site = await setup();
  const report = await site.folder({
    "index.html": "<h1>Hi</h1>",
    "a.css": "p{color:red}",
  });
  const result = await site.run([report]);
  const [id] = await site.ids();
  const file = join(site.home, `${id}.json`);
  const record = await site.record(id);
  // Standard output holds the link. All other text goes to standard error.
  // The expiry is on standard error, so that an agent can tell the user.
  expect(result.out).toMatch(link(site));
  expect(result.err).toBe(verified(1, 2) + expiry(record.expires_at));
  expect(result.code, result.err).toBe(0);
  expect(record).toMatchObject({
    status: "ready",
    id,
    url: result.out.trim(),
    verify_url: result.out.trim() + ".json",
    version: 1,
    expires_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    write_token: expect.stringMatching(/^plp_w_/),
  });
  // The token is a secret. No output shows it.
  expect(result.out + result.err).not.toContain(String(record.write_token));
  // No temporary file stays next to the record.
  expect(await readdir(site.home)).toEqual([`${id}.json`]);
  if (posix) {
    // Only the owner can read the credentials.
    expect((await stat(site.home)).mode & 0o777).toBe(0o700);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  }
});

test("publishes one file with its own name as the path", async () => {
  const site = await setup();
  const file = join(site.work, "report.md");
  await writeFile(file, "# Report");
  const result = await site.run([file]);
  expect(result.code, result.err).toBe(0);
  expect(result.out).toMatch(link(site));
  expect(result.err).toContain(verified(1, 1));
  expect(Object.keys(site.calls[0].body.files as Data)).toEqual(["report.md"]);
});

test("publishes a file whose name is a property of Object.prototype without ./", async () => {
  const site = await setup();
  // A name without ./ is a path in the current folder.
  const start = process.cwd();
  process.chdir(site.work);
  try {
    for (const name of [
      "constructor",
      "toString",
      "__proto__",
      "hasOwnProperty",
    ]) {
      await writeFile(join(site.work, name), `# ${name}`);
      const result = await site.run([name]);
      expect(result.code, result.err).toBe(0);
      expect(result.out).toMatch(link(site));
      expect(result.err).toContain(verified(1, 1));
      const sent = site.calls.filter((c) => c.path === "/v1/publish");
      expect(Object.keys(sent.at(-1)!.body.files as Data)).toEqual([name]);
    }
  } finally {
    process.chdir(start);
  }
});

test("uploads large files, then checks sizes and digests", async () => {
  const site = await setup();
  const big = "<h1>Big</h1>" + "x".repeat(40000);
  const clip = Buffer.from(
    Uint8Array.from({ length: 4096 }, (_, i) => i % 251),
  );
  const empty = Buffer.alloc(0);
  const report = await site.folder({
    "index.html": big,
    "clip.mp4": clip,
    "empty.txt": empty,
  });
  const result = await site.run([report]);
  expect(result.out).toMatch(link(site));
  expect(result.code, result.err).toBe(0);
  expect(result.err).not.toContain("Uploaded");
  expect(result.err).toContain(verified(1, 3));
  // The first request described each file. No file bytes went inline.
  expect(site.calls[0].body.files).toEqual({
    "clip.mp4": { sha256: sha256(clip), size: 4096 },
    "empty.txt": { sha256: sha256(empty), size: 0 },
    "index.html": { sha256: sha256(bytes(big)), size: big.length },
  });
  // Each upload carried the exact bytes of its file.
  expect(
    site.calls.filter((c) => c.method === "PUT").map((c) => c.bytes),
  ).toEqual([clip, empty, bytes(big)]);
  // The same request came again after the uploads.
  expect(site.calls[4].body).toEqual(site.calls[0].body);
  expect(site.calls.at(-1)).toMatchObject({
    method: "GET",
    path: new URL(result.out.trim()).pathname + ".json",
  });
});

test("gives a large publish more time than one short request", async () => {
  const site = await setup();
  // Time runs 20 times faster, so the 30 seconds of a request are 1.5.
  // The upload takes 3, which is one minute of real time.
  site.fault.uploadDelay = 3000;
  const clock =
    "const t=AbortSignal.timeout.bind(AbortSignal);AbortSignal.timeout=(ms)=>t(Math.ceil(ms/20))";
  const report = await site.folder({
    "index.html": "<h1>Hi</h1>",
    "clip.mp4": Buffer.alloc(19 * 1048576, 7),
  });
  const result = await site.run([report], {
    NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(clock)}`,
  });
  expect(result.code, result.err).toBe(0);
  // One upload for each file, so no request stopped and started again.
  expect(site.calls.filter((c) => c.method === "PUT")).toHaveLength(2);
});

test("keeps twelve uploads open at one time", async () => {
  const site = await setup();
  site.fault.uploadDelay = 300;
  const files: Record<string, string> = { "index.html": "<h1>Hi</h1>" };
  for (let i = 0; i < 20; i++) files[`${i}.txt`] = `${i}`.repeat(20000);
  const result = await site.run([await site.folder(files)]);
  expect(result.code, result.err).toBe(0);
  expect(site.uploading.most).toBe(12);
});

test("sends small text and images inline and uploads other small binaries", async () => {
  const site = await setup();
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 26, 10]);
  const font = Buffer.from([0, 159, 146, 150, 255, 254, 0, 1]);
  const report = await site.folder({
    "index.html": "<h1>Hi</h1>",
    "logo.png": png,
    "font.woff2": font,
  });
  const result = await site.run([report]);
  expect(result.code, result.err).toBe(0);
  expect(site.calls[0].body.files).toEqual({
    "font.woff2": { sha256: sha256(font), size: font.length },
    "index.html": "<h1>Hi</h1>",
    "logo.png": { base64: png.toString("base64") },
  });
  expect(result.err).not.toContain("Uploaded font.woff2\n");
  expect(result.err).toContain(verified(1, 3));
});

test("keeps the bytes of a file that starts with a byte order mark", async () => {
  const site = await setup();
  const bom = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from("x"),
  ]);
  const report = await site.folder({ "index.html": bom });
  const result = await site.run([report]);
  expect(result.code, result.err).toBe(0);
  expect((await site.record((await site.ids())[0])).files).toEqual([
    { path: "index.html", digest: sha256(bom), size: 4 },
  ]);
});

test("sends the same request again when a connection breaks", async () => {
  const site = await setup();
  const report = await site.folder({
    "index.html": "<h1>Hi</h1>",
    "big.js": "x".repeat(40000),
  });
  // The server reads no publish request. Then it commits a version, but its
  // answer is lost. Each time the command sends the same request one more
  // time. The first request leaves no record on the server.
  site.fault.dropRequest = true;
  site.fault.loseAnswer = true;
  const result = await site.run([report]);
  expect(result.code, result.err).toBe(0);
  expect(result.err).toContain(verified(1, 2));
  const posts = site.calls.filter((c) => c.path === "/v1/publish");
  expect(posts).toHaveLength(3);
  // Every request holds the same retry key, so one version exists.
  expect(new Set(posts.map((c) => c.body.retry_key)).size).toBe(1);
  expect(site.plops.size).toBe(1);
  expect([...site.plops.values()][0].version).toBe(1);
});

test("adds versions with --update and keeps the first write token", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Version 1" });
  const first = await site.run([report]);
  const [id] = await site.ids();
  const { write_token: token, expires_at } = await site.record(id);
  await writeFile(join(report, "index.html"), "Version 2");
  const second = await site.run([report, "--update", id]);
  // The link stays the same. An update does not move the expiry.
  expect(second.out).toBe(first.out);
  expect(second.err).toBe(verified(2, 1) + expiry(expires_at));
  expect(second.code).toBe(0);
  // The server sees the token of the first publish and the saved version.
  // The update repeats the saved title, so the title of the Plop stays.
  expect(site.calls.at(-2)).toMatchObject({
    method: "POST",
    body: {
      id,
      write_token: token,
      expected_version: 1,
      title: "index.html",
    },
  });
  // A new Plop sends no title. The server names it after the entry file.
  expect(site.calls[0].body.title).toBeUndefined();
  expect(await site.record(id)).toMatchObject({
    version: 2,
    url: first.out.trim(),
    write_token: token,
    verified: true,
  });
  expect(await site.ids()).toEqual([id]);
  // The first form of the command still works.
  await writeFile(join(report, "index.html"), "Version 3");
  expect((await site.run([report, id])).out).toBe(first.out);
  expect((await site.run([`--update=${id}`, report])).out).toBe(first.out);
  expect(await site.record(id)).toMatchObject({
    version: 4,
    write_token: token,
  });
  expect(site.plops.size).toBe(1);
});

test("checks the exact file set of a new version", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi", "old.css": "p{}" });
  await site.run([report]);
  const [id] = await site.ids();
  await rm(join(report, "old.css"));
  await writeFile(join(report, "new.css"), "p{}");
  const result = await site.run([report, "--update", id]);
  expect(result.code, result.err).toBe(0);
  expect(result.err).toContain(verified(2, 2));
  expect((site.calls.at(-1).sent as Data).files).toEqual([
    { path: "index.html", digest: sha256(bytes("Hi")), size: 2 },
    { path: "new.css", digest: sha256(bytes("p{}")), size: 3 },
  ]);
});

test("a dry run for an update shows the saved version and the command", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Version 1" });
  await site.run([report]);
  const [id] = await site.ids();
  const before = site.calls.length;
  const { expires_at } = await site.record(id);
  const result = await site.run([report, "--update", id, "--dry-run"]);
  expect(result.code, result.err).toBe(0);
  expect(result.err).toBe("");
  expect(result.out).toBe(
    `Dry run: nothing is sent to ${site.root}.\n` +
      `Add a version to ${id}. This machine saved version 1. The Plop expires at ${expires_at}.\n` +
      "Publish 1 file, 9 bytes, inline.\n" +
      "Entry file: index.html\n" +
      "         9  index.html\n" +
      `Command: ${hint(site, `${report} --update ${(await site.record(id)).url}`)}\n`,
  );
  expect(site.calls).toHaveLength(before);
});

test("a dry run of an expired Plop exits with 1 and prints no update", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Version 1" });
  await site.run([report]);
  const [id] = await site.ids();
  const expires = "2020-01-01T00:00:00.000Z";
  await site.save(id, { ...(await site.record(id)), expires_at: expires });
  const before = site.calls.length;
  const result = await site.run([report, "--update", id, "--dry-run"]);
  expect(result.code, result.err).toBe(1);
  expect(result.out).not.toContain("Command:");
  expect(result.out).toContain(
    `This machine saved version 1. The Plop expires at ${expires}.\n`,
  );
  expect(result.err).toBe(
    `The saved expiry of this Plop is in the past on the clock of this machine, so the server refuses an update. To publish the files as a new Plop, run: ${hint(site, report)}\n`,
  );
  expect(site.calls).toHaveLength(before);
});

test("a dry run lists the files and sends nothing", async () => {
  const site = await setup();
  const page = "<h1>Hi</h1>";
  const script = "console.log(1)".repeat(3000);
  const report = await site.folder({
    "node_modules/lib/index.js": "no",
    "index.html": page,
    "assets/app.js": script,
    ".well-known/x.txt": "no",
    "report.pdf": Buffer.alloc(10),
    "assets/.cache.json": "no",
  });
  const pad = (size: number) => String(size).padStart(10);
  const result = await site.run([report, "--dry-run"]);
  expect(result.code, result.err).toBe(0);
  expect(result.err).toBe("");
  expect(result.out).toBe(
    `Dry run: nothing is sent to ${site.root}.\n` +
      `Publish 3 files, ${page.length + script.length + 10} bytes, by staged upload.\n` +
      "Entry file: index.html\n" +
      `${pad(script.length)}  assets/app.js  (upload)\n` +
      `${pad(page.length)}  index.html  (upload)\n` +
      `${pad(10)}  report.pdf  (upload)\n`,
  );
  expect(site.calls).toEqual([]);
  // No request, no directory, no file.
  await expect(stat(site.home)).rejects.toMatchObject({ code: "ENOENT" });
});

test("a dry run marks the files of a small bundle that need an upload", async () => {
  const site = await setup();
  const report = await site.folder({
    "index.html": "<h1>Hi</h1>",
    "data.bin": Buffer.from([0, 159, 146]),
    "logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  });
  const result = await site.run([report, "--dry-run"]);
  expect(result.code, result.err).toBe(0);
  expect(result.out).toContain(
    "Publish 3 files, 18 bytes, inline, with 1 file by staged upload.\n",
  );
  expect(result.out).toContain("        3  data.bin  (upload)\n");
  expect(result.out).toContain("        4  logo.png\n");
});

test("a dry run reports a bundle without an entry file", async () => {
  const site = await setup();
  const report = await site.folder({ "a.txt": "a", "b.txt": "b" });
  const result = await site.run([report, "--dry-run"]);
  expect(result.code, result.err).toBe(1);
  expect(result.out).toContain("Entry file: none\n");
  expect(result.err).toMatch(/^The server needs an entry file\./);
  // The only Markdown file of a folder is the entry file.
  const notes = await site.folder({ "notes.md": "# Notes", "a.css": "p{}" });
  expect((await site.run([notes, "--dry-run"])).out).toContain(
    "Entry file: notes.md\n",
  );
  // Two Markdown files leave no entry file.
  const both = await site.folder({ "a.md": "a", "b.md": "b" });
  expect((await site.run([both, "--dry-run"])).code).toBe(1);
});

test("stops before the first request for an empty folder or a bundle without an entry file", async () => {
  const site = await setup();
  const empty = await site.folder({});
  // Each name of this folder is skipped.
  const hidden = await site.folder({
    ".hidden/x.txt": "x",
    "node_modules/lib/index.js": "x",
  });
  for (const folder of [empty, hidden]) {
    const result = await site.run([folder]);
    expect(result).toMatchObject({
      code: 1,
      out: "",
      err: `There is no file to publish in ${folder}. The command skips each name that starts with a dot, and it skips node_modules.\n`,
    });
  }
  // A real run gives the same clear message as a dry run.
  const bundle = await site.folder({ "a.txt": "a", "b.txt": "b" });
  const result = await site.run([bundle]);
  expect(result).toMatchObject({
    code: 1,
    out: "",
    err: "The server needs an entry file. Add a root index.html, keep one Markdown file, or publish one file.\n",
  });
  expect(site.calls).toEqual([]);
  // No request means no directory for credentials.
  await expect(stat(site.home)).rejects.toMatchObject({ code: "ENOENT" });
});

test("stops before the first request when a bundle breaks a limit", async () => {
  const site = await setup();
  const files = Object.fromEntries(
    Array.from({ length: 99 }, (_, i) => [`f${i}.txt`, "x"]),
  );
  // 100 files are the limit.
  const edge = await site.folder({ "index.html": "Hi", ...files });
  expect((await site.run([edge, "--dry-run"])).code).toBe(0);
  const many = await site.folder({
    ...files,
    "index.html": "Hi",
    "more.txt": "x",
  });
  expect(await site.run([many])).toMatchObject({
    code: 1,
    out: "",
    err: "Limit is 100 files and 20 MiB.\n",
  });
  // A sparse file of 20 MiB and one byte takes no disk space.
  const huge = await site.folder({ "index.html": "Hi", "big.bin": "" });
  await truncate(join(huge, "big.bin"), 20 * 1024 * 1024 + 1);
  expect((await site.run([huge])).err).toBe("Limit is 100 files and 20 MiB.\n");
  expect(site.calls).toEqual([]);
});

test("reports a missing source and file names that a link cannot carry", async () => {
  const site = await setup();
  const missing = await site.run([join(site.work, "nope")]);
  expect(missing.code).toBe(1);
  expect(missing.out).toBe("");
  expect(missing.err).toMatch(/^There is no file or folder at /);
  for (const name of [
    "100%.html",
    "a?b.html",
    "a#b.css",
    "a\\b.css",
    "a\nb.txt",
    "report\u202efdp.html",
  ]) {
    const report = await site.folder({ "index.html": "Hi", [name]: "x" });
    const result = await site.run([report]);
    expect(result.code, result.err).toBe(1);
    // JSON quotes keep a control character visible.
    expect(result.err).toContain(
      `A link cannot carry this file name. Use 512 characters or fewer, with no ?, #, %, \\, control character or invisible format character: ${JSON.stringify(name)}\n`,
    );
  }
  expect(site.calls).toEqual([]);
});

test.skipIf(process.platform === "darwin")(
  "normalizes file names like the server",
  async () => {
    const site = await setup();
    const nfd = "e\u0301.css";
    const nfc = "e\u0301.css".normalize("NFC");
    const report = await site.folder({ "index.html": "Hi", [nfd]: "body{}" });
    const result = await site.run([report]);
    expect(result.code, result.err).toBe(0);
    expect(result.err).toContain(verified(1, 2));
    expect(Object.keys(site.calls[0].body.files as Data)).toEqual([
      nfc,
      "index.html",
    ]);
    // Two names that differ only in normalization make one path on the server.
    const both = await site.folder({
      "index.html": "Hi",
      [nfd]: "a",
      [nfc]: "b",
    });
    const clash = await site.run([both]);
    expect(clash.code).toBe(1);
    expect(clash.err).toContain(
      `same name after Unicode normalization: ${nfc}\n`,
    );
  },
);

test("refuses an update without usable credentials and sends nothing", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  const id = "3f2a8c1b-5d0e-4f6a-9b1c-2d3e4f5a6b7c";
  const file = join(site.home, `${id}.json`);
  /** A refused update prints no link, no saved token and the given text. */
  const refused = async (args: string[], message: string) => {
    const result = await site.run(args);
    expect(result.code, result.err).toBe(1);
    expect(result.out).toBe("");
    expect(result.err).toContain(message);
    expect(result.out + result.err).not.toContain("plp_w_secret");
  };
  for (const args of [
    [report, "--update", id],
    [report, "--update", id, "--dry-run"],
  ])
    await refused(
      args,
      `This machine has no saved update credentials for ${id}. An update needs the write token from the first publish on this machine. \`ploplet list\` shows what this machine can update.`,
    );
  await site.save(id, { version: 1 });
  await refused(
    [report, "--update", id],
    `The saved file ${file} has no write token or no version.`,
  );
  // A record without a link can belong to any server. The command fails
  // closed: it sends no token, and it says what the file needs.
  await site.save(id, { version: 1, write_token: "plp_w_secret" });
  await refused(
    [report, "--update", id],
    `The saved file ${file} has no link, so this command cannot tell which server made the Plop. It sends no write token.`,
  );
  await writeFile(file, "{not json");
  await refused(
    [report, "--update", id],
    `The saved file ${file} is not valid JSON.`,
  );
  // A failed update changes no saved record.
  expect(await readFile(file, "utf8")).toBe("{not json");
  expect(site.calls).toEqual([]);
});

test("adopts a Plop from a saved token and version", async () => {
  const site = await setup();
  // A different client made this Plop. Its link, token and version are known.
  const report = await site.folder({ "index.html": "Hi" });
  await site.run([report]);
  const [id] = await site.ids();
  const { write_token, url } = await site.record(id);
  await site.save(id, { url, write_token, version: 1 });
  const result = await site.run([report, "--update", id]);
  expect(result.code, result.err).toBe(0);
  expect(result.err).toContain(verified(2, 1));
  // The update changed the Plop. It made no new Plop.
  expect(site.plops.size).toBe(1);
  expect(await site.record(id)).toMatchObject({ id, version: 2, write_token });
  // The record holds no title, so the update sends none.
  const update = site.calls.find(
    (c) => c.path === "/v1/publish" && c.body.id === id,
  )!;
  expect(update.body.title).toBeUndefined();
});

test("an update sends the title of the first publish", async () => {
  const site = await setup();
  // Another client made this Plop and gave it a title. Its link and token
  // are known.
  const report = await site.folder({ "index.html": "Hi" });
  await site.run([report]);
  const [id] = await site.ids();
  const { write_token, url } = await site.record(id);
  await site.save(id, { url, write_token, version: 1, title: "Q3 report" });
  const result = await site.run([report, "--update", id]);
  expect(result.code, result.err).toBe(0);
  const update = site.calls.find(
    (c) => c.path === "/v1/publish" && c.body.id === id,
  )!;
  // The server gives a request with no title the name of the entry file.
  // The saved title keeps the title of the first publish.
  expect(update.body.title).toBe("Q3 report");
});

test("--title sets the title of a new Plop and of an update", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  expect((await site.run([report, "--title", "Q3 report"])).code).toBe(0);
  const [id] = await site.ids();
  const first = site.calls.find((c) => c.path === "/v1/publish")!;
  expect(first.body.title).toBe("Q3 report");
  await site.save(id, { ...(await site.record(id)), title: "Q3 report" });
  const result = await site.run([report, "--update", id, "--title=Q4 report"]);
  expect(result.code, result.err).toBe(0);
  const update = site.calls.find(
    (c) => c.path === "/v1/publish" && c.body.id === id,
  )!;
  expect(update.body.title).toBe("Q4 report");
});

test("updates from a record of the first command line on a server without verify_url", async () => {
  const site = await setup();
  site.fault.omitVerifyUrl = true;
  const report = await site.folder({ "index.html": "Hi" });
  expect((await site.run([report])).code).toBe(0);
  const [id] = await site.ids();
  // The first command line saved exactly these fields.
  const { status, title, url, version, expires_at, write_token } =
    await site.record(id);
  await site.save(id, {
    status,
    id,
    title,
    url,
    version,
    expires_at,
    write_token,
  });
  const before = site.calls.length;
  await writeFile(join(report, "index.html"), "New");
  const result = await site.run([report, "--update", id]);
  expect(result.code, result.err).toBe(0);
  expect(result.err).toContain(verified(2, 1));
  // The check reads the viewer link with the .json suffix.
  expect(
    site.calls.slice(before).filter((c) => c.method === "GET"),
  ).toMatchObject([
    {
      method: "GET",
      path: new URL(url as string).pathname + ".json",
      body: {},
    },
  ]);
  expect(await site.record(id)).toMatchObject({ version: 2, write_token });
  expect(site.plops.size).toBe(1);
});

test("reads the file list at the viewer link only", async () => {
  const site = await setup();
  site.fault.verifyUrl = "http://169.254.169.254/latest/meta.json";
  const report = await site.folder({ "index.html": "Hi" });
  const result = await site.run([report]);
  expect(result.code, result.err).toBe(0);
  expect(site.calls.filter((c) => c.method === "GET")).toMatchObject([
    {
      method: "GET",
      path: new URL(result.out.trim()).pathname + ".json",
      body: {},
    },
  ]);
});

test("uploads only the files that it described", async () => {
  const site = await setup();
  site.fault.pending = () => [
    { path: "secret.txt", size: 1, url: "http://127.0.0.1:1/x" },
  ];
  const report = await site.folder({ "index.html": "x".repeat(40000) });
  const result = await site.run([report]);
  expect(result.code, result.err).toBe(1);
  expect(result.out).toBe("");
  expect(result.err).toMatch(
    /^The server asked for an upload of a file that this command did not send: "secret\.txt"\.\n$/,
  );
  expect(site.calls.filter((c) => c.method === "PUT")).toEqual([]);
});

/** The start of the message for a committed version with a failed check. */
const failed = (detail = "") =>
  `The server reports version 1 as ready, but the check failed: ${detail}`;
const change =
  (edit: (files: Stored[]) => Stored[]) =>
  (meta: Data): unknown => ({ ...meta, files: edit(meta.files as Stored[]) });
const index = (files: Stored[]) => files.find((f) => f.path === "index.html")!;
const without = (path: string) => (files: Stored[]) =>
  files.filter((f) => f.path !== path);

test.each<[string, (meta: Data) => unknown, string]>([
  [
    "a changed digest",
    change((f) => [
      ...without("index.html")(f),
      { ...index(f), digest: hex("0") },
    ]),
    "index.html has different bytes on the server",
  ],
  [
    "a changed size",
    change((f) => [
      ...without("index.html")(f),
      { ...index(f), size: index(f).size + 1 },
    ]),
    "index.html has different bytes on the server",
  ],
  [
    "a missing file",
    change(without("index.html")),
    "index.html is not on the server",
  ],
  [
    "an extra file",
    change((f) => [...f, { path: "extra.txt", digest: hex("a"), size: 1 }]),
    "extra.txt is on the server but was not sent",
  ],
  [
    "a doubled file",
    change((f) => [...f, f[0]]),
    "the server lists a file twice",
  ],
  [
    "no file list",
    (meta: Data) => ({ id: meta.id, version: meta.version }),
    "a.css is not on the server; index.html is not on the server",
  ],
  [
    "no id",
    (meta: Data) => ({ version: meta.version }),
    "describes a different Plop",
  ],
  [
    "another version",
    (meta: Data) => ({ ...meta, version: 2 }),
    "the server shows version 2 at",
  ],
  [
    "another Plop",
    (meta: Data) => ({ ...meta, id: "00000000-0000-4000-8000-000000000000" }),
    "describes a different Plop",
  ],
  ["no metadata", () => "not an object", "holds no file list"],
])("keeps the link back when the server shows %s", async (_, edit, problem) => {
  const site = await setup();
  site.fault.listed = edit;
  const report = await site.folder({ "index.html": "Hi", "a.css": "p{}" });
  const result = await site.run([report]);
  const [id] = await site.ids();
  expect(result.code, result.err).toBe(1);
  expect(result.out).toBe("");
  expect(result.err).toContain(failed());
  expect(result.err).toContain(problem);
  // The message gives the way back: the saved credentials and the command
  // for a corrected version.
  expect(result.err).toContain(
    `Update credentials are saved in ${join(site.home, `${id}.json`)}. Publish a corrected version with: ${hint(site, `${report} --update ${(await site.record(id)).url}`)}`,
  );
  // The credentials survive, so that a corrected version can follow.
  // The record says that the check did not pass.
  expect(await site.record(id)).toMatchObject({
    status: "ready",
    write_token: expect.stringMatching(/^plp_w_/),
    verified: false,
  });
});

test("list marks a Plop whose check failed until an update passes", async () => {
  const site = await setup();
  site.fault.listed = change(without("index.html"));
  const report = await site.folder({ "index.html": "Hi" });
  expect((await site.run([report])).code).toBe(1);
  const [id] = await site.ids();
  const { expires_at, url } = await site.record(id);
  const shown = await site.run(["list"]);
  expect(shown.out).toBe(
    `${id}  v1  ${String(expires_at)}  ${String(url)}  (check failed)\n`,
  );
  // The next version passes the check. The list shows no mark then.
  site.fault.listed = undefined;
  await writeFile(join(report, "index.html"), "New");
  const update = await site.run([report, "--update", id]);
  expect(update.code, update.err).toBe(0);
  expect(await site.record(id)).toMatchObject({ version: 2, verified: true });
  expect((await site.run(["list"])).out).toBe(
    `${id}  v2  ${String(expires_at)}  ${String(url)}\n`,
  );
});

test.each([404, 500])(
  "keeps the link back when the file list answers %s",
  async (status) => {
    const site = await setup();
    site.fault.verifyStatus = status;
    const report = await site.folder({ "index.html": "Hi" });
    const result = await site.run([report]);
    expect(result.code, result.err).toBe(1);
    expect(result.out).toBe("");
    expect(result.err).toContain(
      failed(`the server answered ${status} at ${site.root}/`),
    );
    expect(result.err).toContain(".json. Update credentials are saved in ");
    // The Plop is live on the server. The saved record keeps its link.
    expect((await site.record((await site.ids())[0])).url).toMatch(
      new RegExp(`^${site.root}/`),
    );
  },
);

test("keeps the link back when no connection reaches the file list", async () => {
  const site = await setup();
  // The command reads the file list two times at most.
  site.fault.dropGets = 10;
  const report = await site.folder({ "index.html": "Hi" });
  const result = await site.run([report]);
  const [id] = await site.ids();
  expect(result.code, result.err).toBe(1);
  expect(result.out).toBe("");
  expect(result.err).toContain(
    failed("the server did not answer at " + site.root + "/"),
  );
  expect(result.err).toContain(
    `Update credentials are saved in ${join(site.home, `${id}.json`)}.`,
  );
  expect(site.calls.filter((c) => c.method === "GET")).toEqual([]);
});

test("stops before the first request when this machine cannot save credentials", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  // Without a saved write token, this machine cannot add a version later.
  // The command says so before the server makes a Plop.
  const refused = async (home: string) => {
    const result = await site.run([report], { PLOPLET_HOME: home });
    expect(result.code, result.err).toBe(1);
    expect(result.out).toBe("");
    expect(result.err).toContain(
      `This command cannot save update credentials in ${home}: `,
    );
    expect(result.err).toContain("this machine cannot add a version later");
    expect(result.err).toContain("set PLOPLET_HOME");
  };
  // A file is in the place of the parent of the directory.
  await writeFile(join(site.base, "file"), "x");
  await refused(join(site.base, "file", "credentials"));
  // A directory that exists, but refuses a new file. Root writes there.
  if (posix && process.getuid?.() !== 0) {
    await mkdir(site.home, { recursive: true });
    await chmod(site.home, 0o500);
    await refused(site.home);
    expect(await readdir(site.home)).toEqual([]);
  }
  expect(site.calls).toEqual([]);
  expect(site.plops.size).toBe(0);
});

test("gives the live link on standard error when a save fails after the publish", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  // A directory in the place of the record stops the save. The server
  // committed the Plop at that point.
  site.fault.onReady = (ready) =>
    mkdir(join(site.home, `${String(ready.id)}.json`, "x"), {
      recursive: true,
    });
  const result = await site.run([report]);
  const [plop] = [...site.plops.values()];
  expect(result.code, result.err).toBe(1);
  // Standard output holds no link, because the exit code is 1.
  expect(result.out).toBe("");
  const lines = result.err.split("\n");
  expect(lines).toHaveLength(4);
  // The line names the error and the way to repair the directory.
  expect(lines[0]).toMatch(
    new RegExp(
      `^This machine cannot save the update credentials: EISDIR: .*\\. Check that ${site.home} is writable, or set PLOPLET_HOME to a directory that only your user can read\\.$`,
    ),
  );
  expect(lines.slice(1)).toEqual([
    `Live link, not on standard output: ${site.root}/${plop.slug}`,
    "The server holds version 1, but the update credentials are not saved on this machine. This machine cannot update the Plop.",
    "",
  ]);
  // The write token is lost, but it is not printed. No temporary file
  // with the token stays.
  expect(result.out + result.err).not.toContain(plop.token);
  expect(await readdir(site.home)).toEqual([`${plop.id}.json`]);
  // When the check fails also, a corrected version cannot follow.
  site.fault.listed = change(without("index.html"));
  const second = await site.run([report]);
  expect(second.code, second.err).toBe(1);
  expect(second.out).toBe("");
  expect(second.err).toContain(
    "The update credentials are not saved, so this machine cannot publish a corrected version.",
  );
  expect(second.err).toContain("Live link, not on standard output: ");
});

test("explains when no server answers", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  await site.stop();
  const result = await site.run([report]);
  expect(result.code, result.err).toBe(1);
  expect(result.out).toBe("");
  expect(result.err).toBe(
    `The server did not answer at ${site.root}. Use --retry-key <uuid> if retrying to avoid creating a duplicate Plop.\n`,
  );
  // Nothing is saved for a publish without an answer.
  expect(await site.ids()).toEqual([]);
});

test.each<[number, unknown, (root: string) => string]>([
  [
    413,
    { code: "too_large", message: "A version is limited to 20 MiB." },
    () => "A version is limited to 20 MiB. [too_large]",
  ],
  [
    429,
    {
      code: "limited",
      message: "Creation limit reached.",
      next_action: "Try again next hour.",
    },
    // The next step of the server is a part of the message.
    () => "Creation limit reached. [limited] Try again next hour.",
  ],
  [
    422,
    { code: "blocked", message: "The content is not permitted." },
    () => "The content is not permitted. [blocked]",
  ],
  [
    200,
    { status: "blocked", code: "blocked", message: "Blocked." },
    () => "Blocked. [blocked]",
  ],
  [
    200,
    { status: "ready", id: "x" },
    (root) => `The server answered 200 at ${root}.`,
  ],
  [
    502,
    "<html>Bad gateway</html>",
    (root) => `The server answered 502 at ${root}.`,
  ],
])(
  "prints no link when the server answers %s",
  async (status, body, message) => {
    const site = await setup();
    site.fault.answer = (path) =>
      path === "/v1/publish" ? [status, body] : null;
    const report = await site.folder({ "index.html": "Hi" });
    const result = await site.run([report]);
    expect(result.code, result.err).toBe(1);
    expect(result.out).toBe("");
    expect(result.err).toBe(message(site.root) + "\n");
    // Nothing is saved for a publish that did not commit. No directory
    // is made.
    expect(await site.ids()).toEqual([]);
    await expect(stat(site.home)).rejects.toMatchObject({ code: "ENOENT" });
  },
);

test("saves nothing when the answer of an update names another Plop", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  await site.run([report]);
  const [id] = await site.ids();
  const before = await site.record(id);
  const other = "00000000-0000-4000-8000-00000000ffff";
  site.fault.answer = (path) =>
    path === "/v1/publish"
      ? [
          200,
          {
            status: "ready",
            id: other,
            url: `${site.root}/fumoki-kinato-sunaki-oneko`,
            version: 9,
          },
        ]
      : null;
  const result = await site.run([report, "--update", id]);
  expect(result.code, result.err).toBe(1);
  expect(result.out).toBe("");
  expect(result.err).toBe(
    `The server committed version 9 of ${other}, not of ${id}. This command saves no record for it.\n`,
  );
  // The record of the Plop stays as it was.
  expect(await site.ids()).toEqual([id]);
  expect(await site.record(id)).toEqual(before);
});

test("prints no link and no upload address when an upload fails", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "x".repeat(40000) });
  // The server refuses the bytes, with an answer and with no answer.
  const retry = "Send the bytes of the file again.";
  site.fault.answer = (path) =>
    path.startsWith("/v1/uploads/")
      ? [
          400,
          {
            code: "digest_mismatch",
            message: "Upload does not match its sha256.",
            next_action: retry,
          },
        ]
      : null;
  const refused = await site.run([report]);
  // The next step of the server is a part of the message.
  expect(refused.err).toBe(
    `Upload of index.html failed: Upload does not match its sha256. [digest_mismatch] ${retry}\n`,
  );
  site.fault.answer = (path) =>
    path.startsWith("/v1/uploads/") ? [502, "<html>Bad gateway</html>"] : null;
  // The message shows the server of the upload address, and no more.
  const gateway = await site.run([report]);
  expect(gateway.err).toBe(
    `Upload of index.html failed: the server answered 502 at ${site.root}.\n`,
  );
  site.fault.answer = undefined;
  // The command tries each upload two times at most.
  site.fault.dropUploads = 10;
  const silent = await site.run([report]);
  expect(silent.err).toBe(
    `Upload of index.html failed: the server did not answer at ${site.root}. Use --retry-key <uuid> if retrying to avoid creating a duplicate Plop.\n`,
  );
  // An address of another host shows its server part only: no user
  // information and no path.
  site.fault.pending = () => [
    {
      path: "index.html",
      size: 40000,
      url: "http://key:secret@127.0.0.1:1/ticket",
    },
  ];
  const far = await site.run([report]);
  expect(far.err).toBe(
    "Upload of index.html failed: the server did not answer at http://127.0.0.1:1. Use --retry-key <uuid> if retrying to avoid creating a duplicate Plop.\n",
  );
  for (const result of [refused, gateway, silent, far]) {
    expect(result.code, result.err).toBe(1);
    expect(result.out).toBe("");
    // An upload address holds a ticket for the Plop. The message names
    // the file and the server only.
    expect(result.err).not.toMatch(/\/v1\/uploads\/[0-9a-f]{64}/);
    expect(result.err).not.toContain("secret");
  }
  expect(await site.ids()).toEqual([]);
});

test("explains an update that the server refuses, with a way back", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  const first = await site.run([report]);
  const [id] = await site.ids();
  const file = join(site.home, `${id}.json`);
  const before = await site.record(id);
  // The saved version is not the version on the server: another client
  // may have added a version. Each run fails again until the file follows.
  await site.save(id, { ...before, version: 7 });
  const stale = await site.run([report, "--update", id]);
  expect(stale.code).toBe(1);
  expect(stale.out).toBe("");
  expect(stale.err).toMatch(
    new RegExp(
      `^Update of ${id} failed: Expected version does not match\\. \\[stale\\] ${next}`,
    ),
  );
  expect(stale.err).toContain(`The saved file ${file} has version 7,`);
  expect(stale.err).toContain(
    `Read ${first.out.trim()}.json for the version on the server. Set "version" in that file to that number, then run the command again.\n`,
  );
  // A failed update changes no saved record.
  expect(await site.record(id)).toEqual({ ...before, version: 7 });
  // The file list names version 1. With that version in the file, the
  // update adds version 2.
  await site.save(id, { ...before, version: 1 });
  const fixed = await site.run([report, "--update", id]);
  expect(fixed.code, fixed.err).toBe(0);
  expect(fixed.out).toBe(first.out);
  expect((await site.record(id)).version).toBe(2);
  // An expired Plop answers with the same 404 as an unknown id.
  site.fault.answer = (path) =>
    path === "/v1/publish"
      ? [404, { code: "not_found", message: "Resource unavailable." }]
      : null;
  const gone = await site.run([report, "--update", id]);
  expect(gone.code).toBe(1);
  expect(gone.out).toBe("");
  expect(gone.err).toBe(
    `Update of ${id} failed: Resource unavailable. [not_found] The Plop may have expired (the saved expiry is ${before.expires_at}), or the saved token is not valid for it. \`ploplet list\` shows the saved Plops and their expiry.\n`,
  );
  expect((await site.record(id)).version).toBe(2);
});

test("an answer with a code or a message that is not a string prints no object", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  const url = (await site.run([report])).out.trim();
  const id = await site.idOf(url);
  // The contract has a string code and a string message. Another server
  // can send another type, and the message must stay readable.
  const odd = [
    [{ code: { why: 1 }, message: "Try later." }, "Try later.\n"],
    [{ code: 7, message: "Try later." }, "Try later.\n"],
    [{ code: ["a", "b"], message: "Try later." }, "Try later.\n"],
    [{ code: "busy", message: { text: "Try later." } }, ""],
  ];
  for (const [fields, text] of odd) {
    site.fault.answer = (path) =>
      path === "/v1/publish" ? [409, fields] : null;
    const refused = await site.run([report, "--update", id]);
    expect(refused.code, refused.err).toBe(1);
    expect(refused.out).toBe("");
    // A message that is not a string gives the line for the status.
    expect(refused.err).toBe(
      text ? `Update of ${id} failed: ${text}` : `Update of ${id} failed: the server answered 409 at ${site.root}.\n`,
    );
  }
  // The extend route repeats the message of the server after its own text.
  const limit = new Date(Date.now() + 3600000).toISOString();
  site.fault.answer = (path) =>
    path === "/v1/extend"
      ? [409, { code: "max_lifetime", expires_at: limit, message: ["busy"] }]
      : null;
  const full = await site.run(["extend", url]);
  expect(full.code, full.err).toBe(1);
  expect(full.err).toMatch(
    new RegExp(
      `^${url} already expires at .+\\. That is the latest expiry: To share the files after that, publish them again for a new link\\.\\n$`,
    ),
  );
  site.fault.answer = (path) =>
    path === "/v1/extend"
      ? [409, { code: "max_lifetime", expires_at: limit, message: "It is full." }]
      : null;
  const said = await site.run(["extend", url]);
  expect(said.code).toBe(1);
  expect(said.err).toContain(
    "That is the latest expiry: It is full. To share the files after that,",
  );
});

test("sends no write token of one server to another server", async () => {
  const a = await setup();
  const b = await setup();
  const report = await a.folder({ "index.html": "Hi" });
  const first = await a.run([report]);
  const id = (await a.ids())[0];
  const { write_token } = await a.record(id);
  // One custom PLOPLET_HOME serves both servers.
  const shared = { PLOPLET_HOME: a.home };
  const wrong = await b.run([report, "--update", id], shared);
  expect(wrong.code).toBe(1);
  expect(wrong.out).toBe("");
  expect(wrong.err).toBe(
    `The saved file ${join(a.home, `${id}.json`)} holds a Plop of ${a.root}, but this command talks to ${b.root}. The command sends a write token only to its own server. To update that Plop, set PLOPLET_URL to ${a.root}.\n`,
  );
  // `list` does not count that Plop for the other server.
  const listed = await b.run(["list"], shared);
  expect(listed.code).toBe(0);
  expect(listed.out).toBe("");
  expect(listed.err).toBe(
    `This machine has no saved Plops for ${b.root}.\n` +
      `Skipped ${id}.json: it holds a Plop of another server.\n`,
  );
  // The default directory has one folder for each host. The saved link
  // decides there also, for example for one host with and without https.
  const user = join(a.base, "user");
  const host = new URL(b.root).host.replace(/[^\w.-]/g, "_");
  const dir = join(user, ".ploplet", host);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${id}.json`), JSON.stringify(await a.record(id)));
  const copied = await b.run([report, "--update", id], {
    HOME: user,
    PLOPLET_HOME: undefined,
  });
  expect(copied.code).toBe(1);
  expect(copied.err).toContain(
    `holds a Plop of ${a.root}, but this command talks to ${b.root}.`,
  );
  // The other server got no request at all, so it got no token.
  expect(b.calls).toEqual([]);
  for (const result of [wrong, listed, copied])
    expect(result.out + result.err).not.toContain(write_token);
  // With the server of the saved link, the update goes through.
  const right = await a.run([report, "--update", id]);
  expect(right.code, right.err).toBe(0);
  expect(first.out).toBe(right.out);
  expect(b.calls).toEqual([]);
});

test("list shows the saved Plops and no token", async () => {
  const site = await setup();
  const none = await site.run(["list"]);
  expect(none.code).toBe(0);
  expect(none.out).toBe("");
  expect(none.err).toBe(`This machine has no saved Plops for ${site.root}.\n`);
  const first = await site.run([await site.folder({ "index.html": "One" })]);
  const second = await site.run([await site.folder({ "index.html": "Two" })]);
  // `a` is the first Plop here. `b` is the second.
  const a = await site.idOf(first.out.trim());
  const b = await site.idOf(second.out.trim());
  // A date from today stays in the future and in the past on each run.
  const day = 86400000;
  const later = new Date(Date.now() + 8 * day).toISOString();
  const soon = new Date(Date.now() + 2 * day).toISOString();
  await site.save(a, {
    ...(await site.record(a)),
    version: 3,
    expires_at: later,
  });
  await site.save(b, {
    ...(await site.record(b)),
    expires_at: soon,
  });
  // A Plop from another client, and a damaged file.
  const old = "00000000-0000-4000-8000-000000000001";
  await site.save(old, {
    version: 1,
    expires_at: "2020-01-01T00:00:00.000Z",
    url: `${site.root}/rayuka-kinato-sunaki-oneko`,
    write_token: "plp_w_old",
  });
  await writeFile(
    join(site.home, "00000000-0000-4000-8000-000000000002.json"),
    "{",
  );
  const result = await site.run(["list"]);
  expect(result.code, result.err).toBe(0);
  // The list asks no server. It sorts by expiry, latest first.
  expect(result.out).toBe(
    `${a}  v3  ${later}  ${first.out.trim()}\n` +
      `${b}  v1  ${soon}  ${second.out.trim()}\n` +
      // A record from another client holds no result of a check.
      `${old}  v1  2020-01-01T00:00:00.000Z (expired)  ${site.root}/rayuka-kinato-sunaki-oneko  (not checked)\n`,
  );
  expect(result.err).toBe(
    `Plops saved on this machine for ${site.root}.\n` +
      `To update, run ${hint(site, "<file-or-folder> --update <link>")}\n` +
      "Skipped 00000000-0000-4000-8000-000000000002.json: it holds no link.\n",
  );
  // No token reaches the output.
  const tokens = await Promise.all(
    [a, b, old].map(async (id) => String((await site.record(id)).write_token)),
  );
  expect(tokens.every((token) => token.startsWith("plp_w_"))).toBe(true);
  for (const token of tokens)
    expect(result.out + result.err).not.toContain(token);
  // The default directory keeps one list for each server.
  const user = join(site.base, "user");
  const env = { HOME: user, PLOPLET_HOME: undefined };
  const local = await site.run(
    [await site.folder({ "index.html": "Here" })],
    env,
  );
  const here = await site.run(["list"], env);
  expect(here.out).toMatch(
    new RegExp(`^[0-9a-f-]{36}  v1  \\S+  ${local.out.trim()}\\n$`),
  );
  const elsewhere = await site.run(["list"], {
    ...env,
    PLOPLET_URL: "https://ploplet.xyz",
  });
  expect(elsewhere.err).toBe(
    "This machine has no saved Plops for https://ploplet.xyz.\n",
  );
});

test("a hint repeats the command from the npm package", async () => {
  const site = await setup();
  // npx starts a copy of the file below node_modules.
  const pack = join(site.base, "node_modules", ".bin");
  await mkdir(pack, { recursive: true });
  await copyFile(cli, join(pack, "ploplet"));
  site.script = join(pack, "ploplet");
  const report = await site.folder({ "index.html": "Hi" });
  const result = await site.run([report]);
  expect(result.code, result.err).toBe(0);
  const [id] = await site.ids();
  expect(result.err).not.toContain("node_modules");
  const list = await site.run(["list"]);
  expect(list.err).toContain("npx -y ploplet <file-or-folder> --update <link>");
  // The public server needs no PLOPLET_URL. A dry run sends nothing there.
  const { write_token } = await site.record(id);
  await site.save(id, {
    url: "https://ploplet.xyz/mikaro-kinato-sunaki-oneko",
    write_token,
    version: 1,
  });
  const dry = await site.run([report, "--update", id, "--dry-run"], {
    PLOPLET_URL: "https://ploplet.xyz",
  });
  expect(dry.code, dry.err).toBe(0);
  expect(dry.out).toContain(
    `Command: npx -y ploplet ${report} --update https://ploplet.xyz/mikaro-kinato-sunaki-oneko\n`,
  );
});

test.skipIf(process.platform !== "linux")(
  "the link is the last line when a shell joins the two outputs",
  async () => {
    const site = await setup();
    const report = await site.folder({ "index.html": "x".repeat(40000) });
    // Many agents run `ploplet ./report 2>&1` and read the last line.
    const result = await site.run([report], {}, true);
    expect(result.code, result.out).toBe(0);
    expect(result.err).toBe("");
    const lines = result.out.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain(verified(1, 1));
    expect(lines[1]).toBe("");
    expect(lines.at(-1) + "\n").toMatch(link(site));
  },
);

test.skipIf(!posix)(
  "keeps the credentials of each server under the default directory",
  async () => {
    const site = await setup();
    const user = join(site.base, "user");
    const report = await site.folder({ "index.html": "Hi" });
    const first = await site.run([report], {
      HOME: user,
      PLOPLET_HOME: undefined,
    });
    const host = new URL(site.root).host.replace(/[^\w.-]/g, "_");
    const dir = join(user, ".ploplet", host);
    const [name] = await readdir(dir);
    const id = name.slice(0, -5);
    const file = join(dir, name);
    expect(first.err).not.toContain(file);
    expect((await stat(join(user, ".ploplet"))).mode & 0o777).toBe(0o700);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({
      id,
      version: 1,
      write_token: expect.stringMatching(/^plp_w_/),
    });
    // `list` finds the Plop in that directory.
    const found = await site.run(["list"], {
      HOME: user,
      PLOPLET_HOME: undefined,
    });
    expect(found.out).toContain(`${id}  v1  `);
    // The update works from that directory.
    const update = await site.run([report, id], {
      HOME: user,
      PLOPLET_HOME: undefined,
    });
    expect(update.code).toBe(0);
    expect(update.err).toContain(verified(2, 1));
  },
);

test("explains the arguments", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  const id = "3f2a8c1b-5d0e-4f6a-9b1c-2d3e4f5a6b7c";
  // The version comes from the package of the command.
  const { version } = JSON.parse(
    await readFile(join(cliDir, "package.json"), "utf8"),
  );
  const shown = new RegExp(`^${version}\\n$`);
  const cases: [string[], number, RegExp, RegExp][] = [
    [[], 1, /^$/, /^Give a file or folder to publish\.\n\nUsage: ploplet/],
    [["--help"], 0, /^Usage: ploplet <file-or-folder>/, /^$/],
    [["-h", "--dry-run"], 0, /^Usage: ploplet/, /^$/],
    [["--version"], 0, shown, /^$/],
    [["-v"], 0, shown, /^$/],
    [["list", "--version", "x"], 0, shown, /^$/],
    [[report, "--unknown"], 1, /^$/, /^Unknown argument: --unknown\n\nUsage:/],
    [["-", report], 1, /^$/, /^Unknown argument: -\n\nUsage:/],
    [[report, "--update"], 1, /^$/, /^--update needs a link\.\n\nUsage:/],
    [[report, "--title"], 1, /^$/, /^--title needs a text\.\n\nUsage:/],
    [
      [report, "--title", "a", "--title", "b"],
      1,
      /^$/,
      /^Give --title one time\./,
    ],
    [[report, "--entry"], 1, /^$/, /^--entry needs a path\.\n\nUsage:/],
    [
      [report, "--entry", "a", "--entry", "b"],
      1,
      /^$/,
      /^Give --entry one time\./,
    ],
    [["extend"], 1, /^$/, /^Give the link of the Plop to extend\.\n\nUsage:/],
    [
      ["extend", "--update", id],
      1,
      /^$/,
      /^extend takes a link, not --update\./,
    ],
    [
      ["extend", "not-a-link"],
      1,
      /^$/,
      /^Give the link of the Plop, for example/,
    ],
    [
      [report, "--update", "not-a-uuid"],
      1,
      /^$/,
      /^Give the link of the Plop, for example/,
    ],
    [
      [report, "--update", id, "--update", id],
      1,
      /^$/,
      /^Give --update one time\.\n\nUsage:/,
    ],
    [
      [report, "--update", id, "extra"],
      1,
      /^$/,
      /^Unknown argument: extra\n\nUsage:/,
    ],
    [
      [report, "--title", "--json"],
      1,
      /^$/,
      /^--title needs a text\.\n\nUsage:/,
    ],
    [
      ["-report.md"],
      1,
      /^$/,
      /^Unknown argument: -report\.md \(use \.\/-report\.md/,
    ],
    [
      ["list", "--update", id],
      1,
      /^$/,
      /^list takes only --json\.\n\nUsage:/,
    ],
  ];
  for (const [args, code, out, err] of cases) {
    const result = await site.run(args);
    expect(result.code, result.err).toBe(code);
    expect(result.out).toMatch(out);
    expect(result.err).toMatch(err);
  }
  const bad = await site.run([report], { PLOPLET_URL: "ploplet.xyz" });
  expect(bad.code).toBe(1);
  expect(bad.out).toBe("");
  expect(bad.err).toBe(
    "PLOPLET_URL must be an http or https address. It is: ploplet.xyz\n",
  );
  expect(site.calls).toEqual([]);
});

test("the npm package ships the command and not the operator script", async () => {
  const pack = spawnSync("npm", ["pack", "--dry-run", "--json"], {
    cwd: cliDir,
    encoding: "utf8",
  });
  expect(pack.error).toBeUndefined();
  expect(pack.status).toBe(0);
  const [info] = JSON.parse(pack.stdout);
  const manifest = JSON.parse(
    await readFile(join(cliDir, "package.json"), "utf8"),
  );
  expect(info.id).toBe(`${manifest.name}@${manifest.version}`);
  expect(info.files.map((file: { path: string }) => file.path).sort()).toEqual([
    "LICENSE",
    "README.md",
    "package.json",
    "ploplet.mjs",
  ]);
  const root = JSON.parse(
    await readFile(join(cliDir, "../package.json"), "utf8"),
  );
  expect(manifest.bin).toEqual({ ploplet: "ploplet.mjs" });
  expect(manifest.private).toBeUndefined();
  expect(manifest.engines).toEqual(root.engines);
  // The first line starts Node on every platform that has it.
  expect((await readFile(cli, "utf8")).split("\n")[0]).toBe(
    "#!/usr/bin/env node",
  );
});

test("--update takes the link, the link with a suffix, or the four names", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Version 1" });
  const first = await site.run([report]);
  const url = first.out.trim();
  const slug = new URL(url).pathname.slice(1);
  const id = await site.idOf(url);
  const forms = [url, `${url}.json`, slug, `--update=${url}`];
  for (const [n, form] of forms.entries()) {
    await writeFile(join(report, "index.html"), `Version ${n + 2}`);
    const args = form.startsWith("--")
      ? [report, form]
      : [report, "--update", form];
    const result = await site.run(args);
    expect(result.code, result.err).toBe(0);
    expect(result.out).toBe(first.out);
    expect(site.calls.findLast((c) => c.path === "/v1/publish")!.body.id).toBe(
      id,
    );
  }
  expect(await site.record(id)).toMatchObject({ version: 5 });
  expect(site.plops.size).toBe(1);
  // A link that this machine did not publish, and a link of another server.
  const before = site.calls.length;
  const unknown = await site.run([
    report,
    "--update",
    "rayuka-kinato-sunaki-oneko",
  ]);
  expect(unknown.code).toBe(1);
  expect(unknown.out).toBe("");
  expect(unknown.err).toContain(
    "This machine has no saved update credentials for rayuka-kinato-sunaki-oneko.",
  );
  const other = await site.run([
    report,
    "--update",
    `https://ploplet.xyz/${slug}`,
  ]);
  expect(other.code).toBe(1);
  expect(other.err).toContain(
    `The link https://ploplet.xyz/${slug} is on https://ploplet.xyz, but this command talks to ${site.root}.`,
  );
  expect(site.calls).toHaveLength(before);
});

test("--json prints one JSON object with the id, link, version and expiry", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  const result = await site.run([report, "--json"]);
  expect(result.code, result.err).toBe(0);
  expect(result.out.endsWith("\n")).toBe(true);
  expect(result.out.trim().split("\n")).toHaveLength(1);
  const [id] = await site.ids();
  const record = await site.record(id);
  expect(JSON.parse(result.out)).toEqual({
    id,
    url: record.url,
    version: 1,
    expires_at: record.expires_at,
  });
  // No token reaches the output.
  expect(result.out + result.err).not.toContain(String(record.write_token));
  const listed = await site.run(["list", "--json"]);
  expect(listed.code, listed.err).toBe(0);
  expect(JSON.parse(listed.out)).toEqual([
    {
      id,
      url: record.url,
      version: 1,
      expires_at: record.expires_at,
      expired: false,
      permanent: false,
      verified: true,
    },
  ]);
  expect(listed.out).not.toContain(String(record.write_token));
});

test("--entry sends the chosen entry file and refuses one that is not there", async () => {
  const site = await setup();
  const report = await site.folder({ "a.html": "A", "b.html": "B" });
  const result = await site.run([report, "--entry", "b.html"]);
  expect(result.code, result.err).toBe(0);
  expect(site.calls[0].body.entry).toBe("b.html");
  // Without --entry the request holds no entry. The server picks one.
  await site.run([await site.folder({ "index.html": "Hi" })]);
  expect(
    site.calls.findLast((c) => c.path === "/v1/publish")!.body,
  ).not.toHaveProperty("entry");
  const before = site.calls.length;
  const dry = await site.run([report, "--entry=a.html", "--dry-run"]);
  expect(dry.code, dry.err).toBe(0);
  expect(dry.out).toContain("Entry file: a.html\n");
  const missing = await site.run([report, "--entry", "c.html"]);
  expect(missing.code).toBe(1);
  expect(missing.err).toContain(`There is no file c.html in ${report}.`);
  expect(site.calls).toHaveLength(before);
});

test("extend moves the expiry, saves it, and stops at the latest expiry", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  const url = (await site.run([report])).out.trim();
  const id = await site.idOf(url);
  const plop = site.plops.get(id)!;
  // The Plop was made two days ago and has one day left.
  const hour = 3600000;
  plop.created = Date.now() - 48 * hour;
  plop.expires = Date.now() + 24 * hour;
  const { write_token } = await site.record(id);
  const result = await site.run(["extend", url]);
  expect(result.code, result.err).toBe(0);
  expect(result.out).toBe(url + "\n");
  expect(result.err).toMatch(
    /^✓ Extended · Expires .+ · Latest possible expiry .+ UTC\n\n$/,
  );
  expect(plop.expires).toBeGreaterThan(Date.now() + 71 * hour);
  expect(site.calls.at(-1)).toMatchObject({
    path: "/v1/extend",
    body: { id, write_token },
  });
  expect(await site.record(id)).toMatchObject({
    expires_at: new Date(plop.expires).toISOString(),
    write_token,
  });
  expect(result.out + result.err).not.toContain(String(write_token));
  // --json, with the four names.
  const slug = new URL(url).pathname.slice(1);
  const json = await site.run(["extend", slug, "--json"]);
  expect(json.code, json.err).toBe(0);
  expect(JSON.parse(json.out)).toMatchObject({
    id,
    url,
    version: 1,
    expires_at: new Date(plop.expires).toISOString(),
    max_expires_at: new Date(plop.created + 30 * 24 * hour).toISOString(),
  });
  // Near the limit, the Plop expires at the limit. Then it cannot move.
  plop.created = Date.now() - 29 * 24 * hour;
  plop.expires = Date.now() + hour;
  expect((await site.run(["extend", url])).code).toBe(0);
  expect(plop.expires).toBe(plop.created + 30 * 24 * hour);
  const full = await site.run(["extend", url]);
  expect(full.code).toBe(1);
  expect(full.out).toBe("");
  expect(full.err).toContain(`${url} already expires at`);
  expect(full.err).toContain("publish them again for a new link");
  // An expired Plop cannot come back.
  plop.expires = Date.now() - 1;
  const gone = await site.run(["extend", url]);
  expect(gone.code).toBe(1);
  expect(gone.err).toContain(`Extend of ${url} failed: Resource unavailable.`);
  expect(gone.err).toContain("An expired Plop cannot come back.");
});

test("an update with less than a day left names the extend command", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Version 1" });
  const url = (await site.run([report])).out.trim();
  const update = await site.run([report, "--update", url]);
  expect(update.err).not.toContain("extend");
  site.plops.get(await site.idOf(url))!.expires = Date.now() + 2 * 3600000;
  const late = await site.run([report, "--update", url]);
  expect(late.code, late.err).toBe(0);
  expect(late.out).toBe(url + "\n");
  expect(late.err).toContain(
    `The Plop expires in 2 hours. To keep it 72 hours from now, run: ${hint(site, `extend ${url}`)}\n`,
  );
});

test("delete removes the Plop on the server and the saved record", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  const url = (await site.run([report])).out.trim();
  const id = await site.idOf(url);
  const { write_token } = await site.record(id);
  const result = await site.run(["delete", url]);
  expect(result.code, result.err).toBe(0);
  // Standard output holds no link, because the link no longer works.
  expect(result.out).toBe("");
  expect(result.err).toBe(
    `✓ Deleted · ${url} and all its versions no longer work\n\n`,
  );
  expect(result.err).not.toContain(String(write_token));
  expect(site.calls.at(-1)).toMatchObject({
    path: "/v1/delete",
    body: { id, write_token },
  });
  expect(site.plops.has(id)).toBe(false);
  expect(await site.ids()).toEqual([]);
  // The saved record is gone, so a second delete has nothing to send.
  const again = await site.run(["delete", url]);
  expect(again.code).toBe(1);
  expect(again.err).toContain("This machine has no saved update credentials");
  // --json, with the four names.
  const second = (await site.run([report])).out.trim();
  const secondId = await site.idOf(second);
  const json = await site.run([
    "delete",
    new URL(second).pathname.slice(1),
    "--json",
  ]);
  expect(json.code, json.err).toBe(0);
  expect(JSON.parse(json.out)).toEqual({
    status: "deleted",
    id: secondId,
    url: second,
  });
});

test("a refused delete keeps the saved record", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Hi" });
  const url = (await site.run([report])).out.trim();
  const id = await site.idOf(url);
  site.plops.delete(id);
  const result = await site.run(["delete", url]);
  expect(result.code).toBe(1);
  expect(result.err).toContain(
    `Delete of ${url} failed: Resource unavailable.`,
  );
  expect(result.err).toContain("Open " + url + " to check that it is gone.");
  expect(await site.ids()).toEqual([id]);
  expect((await site.run(["delete", "--update", url])).err).toMatch(
    /^delete takes a link, not --update\./,
  );
});

test("files with names of keys or passwords need --include-sensitive", async () => {
  const site = await setup();
  const report = await site.folder({
    "index.html": "Hi",
    "server.pem": "-----BEGIN PRIVATE KEY-----",
    "config/secrets.json": "{}",
    "data/app.sqlite": "x",
  });
  const refused = await site.run([report]);
  expect(refused.code).toBe(1);
  expect(refused.out).toBe("");
  expect(refused.err).toContain(
    "These files may hold keys or passwords: config/secrets.json, data/app.sqlite, server.pem.",
  );
  expect(refused.err).toContain("--include-sensitive");
  expect(site.calls).toEqual([]);
  const plan = await site.run([report, "--dry-run"]);
  expect(plan.code).toBe(1);
  expect(plan.out).toMatch(/server\.pem {2}\(sensitive\)\n/);
  expect(plan.out).not.toMatch(/index\.html.*sensitive/);
  expect(site.calls).toEqual([]);
  const sent = await site.run([report, "--include-sensitive"]);
  expect(sent.code, sent.err).toBe(0);
  expect(sent.out).toMatch(/^http:\/\/.+\n$/);
  // A public key and an ordinary name pass without the option.
  const plain = await site.folder({
    "index.html": "Hi",
    "id_rsa.pub": "ssh-rsa",
    "keyboard.html": "<p>Keys</p>",
  });
  expect((await site.run([plain])).code).toBe(0);

  // Common key files and sensitive folders are refused without --include-sensitive.
  const more = await site.folder({
    "index.html": "Hi",
    ".env.local": "SECRET=1",
    "apikey.txt": "sk-123",
    "keys.txt": "k",
    "token.json": "{}",
    "secrets/note.txt": "x",
  });
  const moreRefused = await site.run([more, "--dry-run"]);
  expect(moreRefused.code).toBe(1);
  expect(moreRefused.err).toContain("apikey.txt");
  expect(moreRefused.err).toContain("keys.txt");
  expect(moreRefused.err).toContain("token.json");
  expect(moreRefused.err).toContain("secrets/note.txt");
  // Passing a dotfile like .env.local directly is also refused.
  const envRefused = await site.run([join(more, ".env.local"), "--dry-run"]);
  expect(envRefused.code).toBe(1);
  expect(envRefused.err).toContain(".env.local");
});

test("dry-run with --json prints structured file and audience metadata", async () => {
  const site = await setup();
  const report = await site.folder({
    "index.html": "<h1>Hello</h1>",
    "notes.txt": "Details",
  });
  const res = await site.run([report, "--dry-run", "--json"]);
  expect(res.code, res.err).toBe(0);
  expect(site.calls).toEqual([]);
  const parsed = JSON.parse(res.out);
  expect(parsed).toMatchObject({
    dry_run: true,
    server: site.root,
    action: "publish",
    entry: "index.html",
    visibility: "unlisted",
    file_count: 2,
    total_bytes: 21,
    mode: "inline",
  });
  expect(parsed.files).toEqual([
    {
      path: "index.html",
      size: 14,
      sha256: sha256(bytes("<h1>Hello</h1>")),
      transport: "inline",
      sensitive: false,
    },
    {
      path: "notes.txt",
      size: 7,
      sha256: sha256(bytes("Details")),
      transport: "inline",
      sensitive: false,
    },
  ]);

  // Sensitive files still emit JSON and exit non-zero without --include-sensitive.
  const risky = await site.folder({
    "index.html": "Hi",
    "key.pem": "secret",
  });
  const blocked = await site.run([risky, "--dry-run", "--json"]);
  expect(blocked.code).toBe(1);
  const blockedData = JSON.parse(blocked.out);
  expect(blockedData.files.find((f: Data) => f.path === "key.pem")).toMatchObject({
    sensitive: true,
  });
});

test("--update --extend updates and extends the expiry in one command", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "v1" });
  const url = (await site.run([report])).out.trim();
  const id = await site.idOf(url);
  // Move expiry back so extend produces a strictly later expiry.
  const plop = site.plops.get(id)!;
  const earlier = Date.now() + 12 * 3600000;
  plop.expires = earlier;
  const v2 = await site.folder({ "index.html": "v2" });
  const res = await site.run([v2, "--update", url, "--extend", "--json"]);
  expect(res.code, res.err).toBe(0);
  const out = JSON.parse(res.out);
  expect(out.version).toBe(2);
  expect(Date.parse(out.expires_at)).toBeGreaterThan(earlier);
  expect(out.max_expires_at).toBeTruthy();
  expect(res.err).toContain("Updated, verified and extended");
  // --extend without --update is a usage error.
  const bad = await site.run([v2, "--extend"]);
  expect(bad.code).toBe(1);
  expect(bad.err).toContain("--extend works with --update.");
});

test("--retry-key safely replays an interrupted publish without duplicating", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Retry me" });
  const key = "11111111-2222-4333-8444-555555555555";
  const first = await site.run([report, "--retry-key", key]);
  expect(first.code, first.err).toBe(0);
  const second = await site.run([report, "--retry-key", key]);
  expect(second.code, second.err).toBe(0);
  expect(second.out.trim()).toBe(first.out.trim());
  expect(site.plops.size).toBe(1);
  const invalid = await site.run([report, "--retry-key", "too-short"]);
  expect(invalid.code).toBe(1);
  expect(invalid.err).toContain("--retry-key needs 32 to 128");
});

test("export and PLOPLET_WRITE_TOKEN allow update, extend and delete from another machine", async () => {
  const site = await setup();
  const report = await site.folder({ "index.html": "Origin machine" });
  const url = (await site.run([report])).out.trim();
  const id = await site.idOf(url);
  const exported = await site.run(["export", url]);
  expect(exported.code, exported.err).toBe(0);
  expect(exported.err).toContain("keep this write token private");
  const token = exported.out.trim();
  expect(token).toMatch(/^plp_w_/);

  // Fresh machine with empty PLOPLET_HOME updates, extends, and deletes via PLOPLET_WRITE_TOKEN.
  const otherHome = join(site.work, "other-machine-home");
  const v2 = await site.folder({ "index.html": "Ephemeral machine" });
  const env = { PLOPLET_HOME: otherHome, PLOPLET_WRITE_TOKEN: token };
  const updated = await site.run([v2, "--update", url, "--json"], env);
  expect(updated.code, updated.err).toBe(0);
  expect(JSON.parse(updated.out)).toMatchObject({ id, url, version: 2 });

  site.plops.get(id)!.expires = Date.now() + 10 * 3600000;
  const extended = await site.run(["extend", url, "--json"], env);
  expect(extended.code, extended.err).toBe(0);
  expect(JSON.parse(extended.out).id).toBe(id);

  const deleted = await site.run(["delete", url, "--json"], env);
  expect(deleted.code, deleted.err).toBe(0);
  expect(JSON.parse(deleted.out)).toMatchObject({
    status: "deleted",
    id,
    url,
  });
});
