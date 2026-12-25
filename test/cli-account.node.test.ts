// ABOUTME: Tests the account commands of the command line: login, logout,
// ABOUTME: keep and download, and a publish of a signed-in machine.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";

const cli = fileURLToPath(new URL("../cli/ploplet.mjs", import.meta.url));
const id = "0186f97b-0d65-4e4a-a219-e45656ed5395";
const slug = "rayuka-kinato-sunaki-oneko";
const writeToken = "plp_w_" + "a".repeat(64);
const updateKey = "plp_k_" + "b".repeat(16) + "_" + "c".repeat(64);
const ticket = "T".repeat(22);
const missing = {
  code: "not_found",
  message: "Resource unavailable.",
  next_action: "Check the request against the skill and try again.",
};
const sha = (data: string | Buffer, form: "hex" | "base64url" = "hex") =>
  createHash("sha256").update(data).digest(form);

type Data = Record<string, unknown>;
type Call = { method: string; path: string; body: Data; auth?: string };
type Result = { code: number | null; out: string; err: string };
type Reply = [status: number, body: unknown];

/**
 * A folder, and one local server with the contracts of Ploplet and of the
 * account service. `replies` gives the answers of a path in place of the
 * usual one, one after the other. The last one stays.
 */
async function setup() {
  const base = await mkdtemp(join(tmpdir(), "ploplet-account-"));
  onTestFinished(() => rm(base, { recursive: true, force: true }));
  const home = join(base, "credentials");
  const work = join(base, "work");
  await mkdir(join(work, "report"), { recursive: true });
  await writeFile(join(work, "report", "index.html"), "<h1>Hi</h1>");
  const calls: Call[] = [];
  const replies = new Map<string, Reply[]>();
  let root = "";
  let logins = 0;
  let version = 0;
  let files: Data[] = [];

  function usual(call: Call): Reply {
    const { path, body } = call;
    const owned = String(body.write_token).startsWith("lwa_");
    const link = `${root}/${slug}`;
    if (path === "/.well-known/ploplet.json") return [200, { account: root }];
    if (path === "/oauth/token")
      return [
        200,
        {
          access_token: `lwa_${++logins}`,
          account: "account-1",
          email: "niko@example.test",
        },
      ];
    if (path === "/oauth/revoke") return [204, undefined];
    if (path === "/v1/publish") {
      files = Object.entries(body.files as Data).map(([name, data]) => ({
        path: name,
        digest: sha(String(data)),
        size: Buffer.byteLength(String(data)),
      }));
      const later = body.id !== undefined;
      return [
        200,
        {
          status: "ready",
          id,
          url: link,
          version: ++version,
          retention: owned ? "permanent" : "temporary",
          limits: { versions: owned ? 50 : 10 },
          expires_at: owned
            ? null
            : new Date(Date.now() + 72 * 3600000).toISOString(),
          verify_url: `${link}.json${owned ? "?k=secret-pass" : ""}`,
          ...(!owned && !later && { write_token: writeToken }),
        },
      ];
    }
    if (path === `/${slug}.json`)
      return version
        ? [200, { id, version, files, expires_at: null }]
        : [404, missing];
    if (path === "/v1/extend")
      return [
        200,
        { status: "ready", id, url: link, version, expires_at: null },
      ];
    if (path === "/v1/delete")
      return [200, { status: "deleted", id, url: link }];
    return [404, missing];
  }

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (part: Buffer) => chunks.push(part));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const call: Call = {
        method: req.method!,
        path: new URL(req.url!, root).pathname,
        body: text ? (JSON.parse(text) as Data) : {},
        auth: req.headers.authorization,
      };
      calls.push(call);
      const queue = replies.get(call.path);
      const [status, body] = !queue
        ? usual(call)
        : queue.length > 1
          ? queue.shift()!
          : queue[0];
      // A negative status breaks the connection in the middle of the body.
      res.writeHead(Math.abs(status), { "Content-Type": "application/json" });
      if (status < 0) {
        res.write(body);
        return void setTimeout(() => req.socket.destroy(), 50);
      }
      res.end(
        body === undefined || Buffer.isBuffer(body)
          ? body
          : JSON.stringify(body),
      );
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  root = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  onTestFinished(
    () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  );

  /** Runs the command. `seen` gets the text on standard error as it grows. */
  function run(
    args: string[],
    { env = {}, seen }: { env?: Data; seen?: (err: string) => void } = {},
  ): Promise<Result> {
    const all: Data = {
      ...process.env,
      PLOPLET_URL: root,
      PLOPLET_HOME: home,
      ...env,
    };
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: work,
      env: all as NodeJS.ProcessEnv,
    });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (s: string) => (out += s));
    child.stderr.setEncoding("utf8").on("data", (s: string) => {
      err += s;
      seen?.(err);
    });
    const timer = setTimeout(() => child.kill(), 20000);
    return new Promise((done, fail) => {
      child.on("error", fail);
      child.on("close", (code) => {
        clearTimeout(timer);
        done({ code, out, err });
      });
    });
  }

  /**
   * Runs `login`, and acts as the browser of its user. `act` gets the
   * callback of the command and the query of the link.
   */
  async function login(
    act = async (back: string, query: URLSearchParams) => {
      await fetch(`${back}?code=lwc_1&state=${query.get("state")}`);
    },
    args = ["login"],
  ) {
    let query: URLSearchParams | undefined;
    let acted: Promise<void> | undefined;
    const result = await run(args, {
      seen(err) {
        const link = err.match(/^(http\S+\/cli\/start\S+)\n/m);
        if (!link || query) return;
        query = new URL(link[1]).searchParams;
        acted = act(query.get("redirect_uri")!, query);
      },
    });
    await acted;
    return { ...result, query: query! };
  }
  const file = async (name: string) =>
    JSON.parse(await readFile(join(home, name), "utf8")) as Data;
  return {
    home,
    work,
    root,
    link: `${root}/${slug}`,
    calls,
    replies,
    run,
    login,
    file,
    record: () => file(`${id}.json`),
    /** The bodies that the server got at one path. */
    sent: (path: string) =>
      calls.filter((c) => c.path === path).map((c) => c.body),
  };
}

test("login asks for consent in a browser and saves the credential privately", async () => {
  const site = await setup();
  const { code, out, err, query } = await site.login(async (back, query) => {
    // Another page on this machine cannot end the sign-in.
    expect((await fetch(`${back}?code=lwc_x&state=wrong`)).status).toBe(404);
    const page = await fetch(`${back}?code=lwc_1&state=${query.get("state")}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("Cache-Control")).toBe("no-store");
  });
  expect(code, err).toBe(0);
  expect(out).toBe("");
  expect(err).toContain("✓ Signed in as niko@example.test");
  expect(err).not.toContain("lwa_");
  expect(Object.fromEntries(query)).toMatchObject({
    product: "ploplet",
    redirect_uri: expect.stringMatching(
      /^http:\/\/127\.0\.0\.1:\d+\/callback$/,
    ),
    code_challenge_method: "S256",
    scope: "publish update status extend delete export",
    name: expect.stringMatching(/^[\p{L}\p{N} ._()-]{1,60}$/u),
  });
  const [grant] = site.sent("/oauth/token");
  expect(grant).toMatchObject({
    code: "lwc_1",
    redirect_uri: query.get("redirect_uri"),
  });
  expect(sha(String(grant.verifier), "base64url")).toBe(
    query.get("code_challenge"),
  );
  expect(await site.file("account.json")).toEqual({
    url: site.root,
    service: site.root,
    token: "lwa_1",
    account: "account-1",
    email: "niko@example.test",
  });
  if (process.platform !== "win32")
    expect((await stat(join(site.home, "account.json"))).mode & 0o777).toBe(
      0o600,
    );
  // A second sign-in replaces the first one, and ends its credential.
  const again = await site.login(undefined, ["login", "--json"]);
  expect(JSON.parse(again.out)).toEqual({
    status: "signed_in",
    email: "niko@example.test",
  });
  expect(site.sent("/oauth/revoke")).toEqual([{ token: "lwa_1" }]);
  expect(await site.file("account.json")).toMatchObject({ token: "lwa_2" });
});

test("a sign-in that is cancelled or refused saves nothing", async () => {
  const site = await setup();
  const cancelled = await site.login(async (back, query) => {
    await fetch(`${back}?error=access_denied&state=${query.get("state")}`);
  });
  expect(cancelled.code).toBe(1);
  expect(cancelled.err).toContain("The sign-in was cancelled in the browser.");
  site.replies.set("/oauth/token", [
    [400, { code: "invalid_code", message: "This code does not work." }],
  ]);
  const refused = await site.login();
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("Sign-in failed: This code does not work.");
  expect(await readdir(site.home)).toEqual([]);
  // A server without accounts, or with an address that is not private.
  for (const account of [null, "http://accounts.example.test"]) {
    site.replies.set("/.well-known/ploplet.json", [[200, { account }]]);
    const none = await site.run(["login"]);
    expect(none.code).toBe(1);
    expect(none.err).toContain("has no accounts. You can publish without one.");
  }
});

test("logout ends the credential, and keeps it when the service does not answer", async () => {
  const site = await setup();
  await site.login();
  site.replies.set("/oauth/revoke", [[503, {}]]);
  const failed = await site.run(["logout"]);
  expect(failed.code).toBe(1);
  expect(failed.err).toContain("the access of this machine still works");
  expect(await site.file("account.json")).toMatchObject({ token: "lwa_1" });
  site.replies.delete("/oauth/revoke");
  const done = await site.run(["logout", "--json"]);
  expect(done.code, done.err).toBe(0);
  expect(JSON.parse(done.out)).toEqual({ status: "signed_out" });
  expect(await readdir(site.home)).toEqual([]);
  expect((await site.run(["logout"])).err).toContain("is not signed in to");
});

test("a signed-in machine publishes, updates, extends, lists and deletes for its account", async () => {
  const site = await setup();
  await site.login();
  const made = await site.run(["report", "--json"]);
  expect(made.code, made.err).toBe(0);
  expect(made.err).toContain("✓ Published and verified · 1 file · Permanent");
  expect(JSON.parse(made.out)).toEqual({
    id,
    url: site.link,
    version: 1,
    expires_at: null,
    retention: "permanent",
    limits: { versions: 50 },
  });
  // The record names the account. The credential stays in one file.
  const record = await site.record();
  expect(record).toMatchObject({ account: "account-1", verified: true });
  expect(JSON.stringify(record)).not.toContain("lwa_");
  const next = await site.run(["report", "--update", site.link]);
  expect(next.code, next.err).toBe(0);
  expect(site.sent("/v1/publish")).toMatchObject([
    { write_token: "lwa_1" },
    { write_token: "lwa_1", id, expected_version: 1 },
  ]);
  expect((await site.run(["extend", site.link])).err).toContain(
    "✓ Permanent · This Plop does not expire",
  );
  const listed = await site.run(["list", "--json"]);
  expect(JSON.parse(listed.out)).toMatchObject([
    { id, expires_at: null, expired: false, permanent: true, verified: true },
  ]);
  expect(listed.err).toContain("Signed in as niko@example.test.");
  expect((await site.run(["list"])).out).toContain("  permanent  ");
  // An account has no write token to print.
  const token = await site.run(["export", site.link]);
  expect(token.code).toBe(1);
  expect(token.err).toContain(`${site.root}/dashboard/plops/${id}`);
  // Without the account, the record alone changes nothing.
  await site.run(["logout"]);
  const out = await site.run(["report", "--update", site.link]);
  expect(out.code).toBe(1);
  expect(out.err).toContain("belongs to an account");
  await site.login();
  expect((await site.run(["delete", site.link])).code).toBe(0);
  expect(site.sent("/v1/delete")).toEqual([{ id, write_token: "lwa_2" }]);
});

test("a credential that ended names the sign-in, and goes to its own server only", async () => {
  const site = await setup();
  await site.login();
  site.replies.set("/v1/publish", [[404, missing]]);
  const ended = await site.run(["report"]);
  expect(ended.code).toBe(1);
  expect(ended.err).toContain("Run `ploplet login` again.");
  site.replies.delete("/v1/publish");
  await writeFile(
    join(site.home, "account.json"),
    JSON.stringify({
      ...(await site.file("account.json")),
      url: "https://ploplet.example",
    }),
  );
  expect((await site.run(["report"])).code).toBe(0);
  expect(site.sent("/v1/publish").at(-1)).not.toHaveProperty("write_token");
});

test("another machine of the account updates a Plop that has a password", async () => {
  const site = await setup();
  await site.login();
  await site.run(["report"]);
  await rm(join(site.home, `${id}.json`));
  site.replies.set(`/${slug}.json`, [
    [401, { code: "locked", message: "This Plop has a password." }],
    [200, { id, version: 1, files: [], expires_at: null }],
    // The check after the update fails here, to show its message.
    [500, {}],
  ]);
  site.calls.length = 0;
  const result = await site.run(["report", "--update", site.link]);
  expect(site.sent("/v1/publish")).toMatchObject([
    { id, expected_version: 1, write_token: "lwa_1" },
  ]);
  // The credential goes with a read only after the server asked for it.
  expect(
    site.calls.filter((c) => c.path.endsWith(".json")).map((c) => c.auth),
  ).toEqual([undefined, "Bearer lwa_1", undefined]);
  // The address of the check holds a pass. No message shows it.
  expect(result.code).toBe(1);
  expect(result.err).toContain(`the server answered 500 at ${site.link}.json`);
  expect(result.err).not.toContain("secret-pass");
});

test("an account can send up to 100 MiB, and others 20 MiB", async () => {
  const site = await setup();
  await writeFile(join(site.work, "big.bin"), Buffer.alloc(21 * 1024 * 1024));
  const small = await site.run(["big.bin", "--dry-run"]);
  expect(small.err).toBe("Limit is 100 files and 20 MiB.\n");
  await site.login();
  expect((await site.run(["big.bin", "--dry-run"])).code).toBe(0);
  await writeFile(join(site.work, "big.bin"), Buffer.alloc(101 * 1024 * 1024));
  const large = await site.run(["big.bin", "--dry-run"]);
  expect(large.err).toBe("Limit is 100 files and 100 MiB.\n");
});

test("keep prints a private link, waits for the account and saves the update key", async () => {
  const site = await setup();
  await site.run(["report"]);
  const open = {
    status: "open",
    id,
    url: `${site.root}/claim/${ticket}`,
  };
  const waiting = { status: "waiting", id };
  const kept = {
    status: "kept",
    id,
    url: site.link,
    version: 1,
    expires_at: null,
    key: updateKey,
  };
  // The first run ends before the payment. The claim stays in the record.
  site.replies.set("/v1/claim", [
    [200, open],
    [404, missing],
  ]);
  const early = await site.run(["keep", site.link]);
  expect(early.code).toBe(1);
  expect(early.err).toContain(`${site.root}/claim/${ticket}`);
  expect(early.err).toContain("Do not share it");
  expect(await site.record()).toMatchObject({
    claim: ticket,
    write_token: writeToken,
  });
  // A later run asks about that claim first.
  site.replies.set("/v1/claim", [
    [200, waiting],
    [200, waiting],
    [200, kept],
  ]);
  const late = await site.run(["keep", site.link]);
  expect(late.code, late.err).toBe(0);
  expect(late.out).toBe(site.link + "\n");
  expect(late.err).toContain("✓ Kept · Permanent");
  expect(late.out + late.err).not.toContain("plp_k_");
  expect(site.sent("/v1/claim")).toEqual([
    { id, write_token: writeToken },
    ...Array.from({ length: 4 }, () => ({ ticket })),
  ]);
  const record = await site.record();
  expect(record).toMatchObject({
    write_token: updateKey,
    expires_at: null,
    retention: "permanent",
  });
  // The limits of the temporary Plop do not stay in the record.
  expect(record).not.toHaveProperty("limits");
  expect(record).not.toHaveProperty("claim");
  // The key updates the Plop. It cannot delete it, but the account can.
  await site.run(["report", "--update", site.link]);
  expect(site.sent("/v1/publish").at(-1)).toMatchObject({
    write_token: updateKey,
  });
  const refused = await site.run(["delete", site.link]);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("an update key cannot delete it");
  expect(site.sent("/v1/delete")).toEqual([]);
  await site.login();
  expect((await site.run(["delete", site.link])).code).toBe(0);
  expect(site.sent("/v1/delete")).toEqual([{ id, write_token: "lwa_1" }]);
});

test("keep needs no browser for a Plop of the account", async () => {
  const site = await setup();
  await site.login();
  await site.run(["report"]);
  site.replies.set("/v1/claim", [
    [
      402,
      {
        code: "pro_required",
        message: "This Plop is temporary. A permanent Plop needs a Pro plan.",
      },
    ],
    [200, { status: "kept", id, url: site.link, version: 1, expires_at: null }],
  ]);
  const free = await site.run(["keep", site.link]);
  expect(free.code).toBe(1);
  expect(free.err).toContain(
    "A permanent Plop needs a Pro plan. [pro_required]",
  );
  const done = await site.run(["keep", site.link, "--json"]);
  expect(done.code, done.err).toBe(0);
  expect(JSON.parse(done.out)).toMatchObject({ id, retention: "permanent" });
  expect(await site.record()).not.toHaveProperty("write_token");
});

test("download saves the archive, and leaves no part of one that stopped", async () => {
  const site = await setup();
  await site.run(["report"]);
  const bytes = Buffer.from("PK archive");
  site.replies.set("/v1/export", [[-200, bytes]]);
  const cut = await site.run(["download", site.link]);
  expect(cut.code).toBe(1);
  expect(cut.err).toContain("No file is saved.");
  expect(await readdir(site.work)).toEqual(["report"]);
  site.replies.set("/v1/export", [[200, bytes]]);
  const done = await site.run(["download", site.link, "--json"]);
  expect(done.code, done.err).toBe(0);
  expect(JSON.parse(done.out)).toEqual({
    id,
    file: `${slug}.zip`,
    bytes: bytes.length,
  });
  expect(await readFile(join(site.work, `${slug}.zip`))).toEqual(bytes);
  expect(site.sent("/v1/export").at(-1)).toEqual({
    id,
    write_token: writeToken,
  });
  // A file that is there stays as it is.
  site.calls.length = 0;
  const twice = await site.run(["download", site.link]);
  expect(twice.code).toBe(1);
  expect(twice.err).toContain(`${slug}.zip is here already.`);
  expect(site.calls).toEqual([]);
  site.replies.set("/v1/export", [[404, missing]]);
  await rm(join(site.work, `${slug}.zip`));
  const gone = await site.run(["download", site.link]);
  expect(gone.err).toContain(`Download of ${site.link} failed: Resource`);
});
