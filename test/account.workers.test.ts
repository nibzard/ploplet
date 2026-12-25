// ABOUTME: Checks which credential may change a Plop, what Pro changes, and
// ABOUTME: how a browser signs in and out, against a stand-in account Worker.
import { sessionCookie } from "../src/core/account";
import { limits, proLimits } from "../src/core/ax";
import { hmac } from "../src/core/auth";
import { accounts, coverage, handle, viewer } from "../src/handlers/account";
import { publish } from "../src/handlers/publish";
import { route } from "../src/routes";
import { env, SELF } from "cloudflare:test";
import { beforeEach, beforeAll, expect, test, vi } from "vitest";
import { agent, session, type Plan } from "./account-fake";
import { migrate } from "./migrate";
import { callback, root, start } from "./signin";

const control = (call: string, body: object) =>
  env.ACCOUNT!.fetch("https://account.internal/v1/" + call, {
    method: "POST",
    body: JSON.stringify(body),
  });
type Answer = { status: string; code?: string; [key: string]: unknown };
const read = async (res: Response) => (await res.json()) as Answer;
const post = (body: unknown, path = "/v1/publish") =>
  SELF.fetch(root + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const files = { "index.html": "<h1>Hi</h1>" };
/** Makes a Plop with the agent credential of an account. */
const create = (a: string) =>
  post({ files, write_token: agent(a), retry_key: crypto.randomUUID() }).then(
    read,
  );
/** Sets the plan of an account in the stand-in. */
const plan = (a: string, p: Plan) => control("__plan", { account: a, plan: p });
/** Makes each call `call` for the account `a` hang in the stand-in. An empty call ends each hang. */
const hang = (call: string, a = "") =>
  control("__hang", { call, ...(a && { account: a }) });
const hex = (size: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(size)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const row = (sql: string, ...bindings: unknown[]) =>
  env.DB.prepare(sql)
    .bind(...bindings)
    .first<Record<string, unknown>>();
const version = (id: unknown) =>
  env.DB.prepare(
    "SELECT version FROM plop_versions WHERE id=? ORDER BY version DESC LIMIT 1",
  )
    .bind(id)
    .first<number>("version");

beforeAll(migrate);
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM rate_buckets").run();
  await hang("");
  await plan("pro", "active");
  await plan("gate", "active");
});

test("a Pro account makes a permanent Plop with Pro limits and no write token", async () => {
  const first = await create("pro");
  expect(first).toMatchObject({
    status: "ready",
    version: 1,
    retention: "permanent",
    expires_at: null,
    limits: proLimits,
  });
  expect(first).not.toHaveProperty("write_token");
  // No answer and no row hold the credential of the account.
  expect(JSON.stringify(first)).not.toContain("lwa_");
  expect(
    await row(
      "SELECT owner,permanent,write_hash FROM plops WHERE id=?",
      first.id,
    ),
  ).toMatchObject({
    owner: "pro",
    permanent: 1,
    write_hash: expect.not.stringContaining("plp_w_"),
  });
  const update = {
    id: first.id,
    write_token: agent("pro"),
    expected_version: 1,
    files: { "index.html": "<h1>New</h1>" },
  };
  expect(await post(update).then(read)).toMatchObject({
    status: "ready",
    version: 2,
    retention: "permanent",
    limits: proLimits,
  });
  // No write token can change a Plop of an account.
  const token = { ...update, expected_version: 2, files };
  expect(
    (await post({ ...token, write_token: "plp_w_" + "0".repeat(64) })).status,
  ).toBe(404);
  expect((await post({ ...token, write_token: first.id })).status).toBe(404);
});

test("a Free account owns a temporary Plop that still expires", async () => {
  const made = await create("free");
  expect(made).toMatchObject({
    status: "ready",
    retention: "temporary",
    limits,
  });
  expect(made).not.toHaveProperty("write_token");
  expect(Date.parse(String(made.expires_at))).toBeGreaterThan(Date.now());
  const auth = { id: made.id, write_token: agent("free") };
  expect(await post(auth, "/v1/extend").then(read)).toMatchObject({
    status: "ready",
  });
  expect(await post(auth, "/v1/delete").then(read)).toMatchObject({
    status: "deleted",
  });
  expect((await SELF.fetch(String(made.url))).status).toBe(404);
});

test("an update of a permanent Plop needs Pro, and a refused update changes nothing", async () => {
  const made = await create("gate");
  const update = {
    id: made.id,
    write_token: agent("gate"),
    expected_version: 1,
    files: { "index.html": "<h1>New</h1>" },
  };
  for (const [state, status, code] of [
    ["free", 402, "pro_required"],
    ["pending", 402, "payment_pending"],
    ["unknown", 503, "account_unavailable"],
    ["down", 503, "account_unavailable"],
  ] as const) {
    await plan("gate", state);
    const res = await post(update);
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ code });
  }
  // The reader sees the Plop as it was.
  expect(await version(made.id)).toBe(1);
  expect((await SELF.fetch(String(made.url))).status).toBe(200);
  await plan("gate", "active");
  expect(await post(update).then(read)).toMatchObject({
    status: "ready",
    version: 2,
  });
});

test("another account, a limited credential and a bad credential get one 404", async () => {
  const made = await create("owner");
  const change = { id: made.id, expected_version: 1, files };
  const update = { ...change, write_token: agent("stranger") };
  expect((await post(update)).status).toBe(404);
  expect(
    (await post({ id: made.id, write_token: agent("stranger") }, "/v1/delete"))
      .status,
  ).toBe(404);
  expect(
    (await post({ id: made.id, write_token: agent("stranger") }, "/v1/extend"))
      .status,
  ).toBe(404);
  // The owner cannot update or publish without that operation.
  const reader = agent("owner", ["status"]);
  expect((await post({ ...change, write_token: reader })).status).toBe(404);
  expect(
    (await post({ files, write_token: reader, retry_key: crypto.randomUUID() }))
      .status,
  ).toBe(404);
  // A credential that the account Worker refuses gives nothing.
  expect((await post({ ...change, write_token: "lwa_bogus" })).status).toBe(
    404,
  );
  // An account cannot take a Plop that nobody owns.
  const anon = await post({ files }).then(read);
  expect(
    (await post({ ...change, id: anon.id, write_token: agent("owner") }))
      .status,
  ).toBe(404);
  // An agent credential is not the write token of an anonymous Plop.
  expect(
    (
      await post({
        ...change,
        id: anon.id,
        write_token: agent(anon.write_token as string),
      })
    ).status,
  ).toBe(404);
  expect(await version(made.id)).toBe(1);
});

test("an update key changes a Plop of an account, but cannot delete it", async () => {
  const made = await create("holder");
  const id = hex(8);
  const secret = await hmac(env.PLOPLET_SECRET, "key:" + made.id + ":" + id);
  const grants = JSON.stringify([{ id, at: Date.now() }]);
  await env.DB.prepare("UPDATE plops SET grants=? WHERE id=?")
    .bind(grants, made.id)
    .run();
  const key = `plp_k_${id}_${secret}`;
  const update = {
    id: made.id,
    expected_version: 1,
    files: { "index.html": "By key" },
  };
  expect(await post({ ...update, write_token: key }).then(read)).toMatchObject({
    status: "ready",
    version: 2,
  });
  // The answer does not repeat the key.
  const bad = { ...update, expected_version: 2 };
  expect(
    (await post({ ...bad, write_token: `plp_k_${id}_${"0".repeat(64)}` }))
      .status,
  ).toBe(404);
  expect(
    (await post({ ...bad, write_token: `plp_k_${"f".repeat(16)}_${secret}` }))
      .status,
  ).toBe(404);
  expect(
    (await post({ id: made.id, write_token: key }, "/v1/delete")).status,
  ).toBe(404);
  expect(
    await post({ id: made.id, write_token: key }, "/v1/extend").then(read),
  ).toMatchObject({ status: "ready" });
  // A removed key stops at once.
  await env.DB.prepare("UPDATE plops SET grants='[]' WHERE id=?")
    .bind(made.id)
    .run();
  expect((await post({ ...bad, write_token: key })).status).toBe(404);
  // A key gives nothing on a Plop that nobody owns.
  const anon = await post({ files }).then(read);
  await env.DB.prepare("UPDATE plops SET grants=? WHERE id=?")
    .bind(grants, anon.id)
    .run();
  expect(
    (await post({ ...update, id: anon.id, write_token: key })).status,
  ).toBe(404);
});

/** Adds an update key to a Plop of an account and returns its text. */
async function keyOf(plop: unknown) {
  const id = hex(8);
  await env.DB.prepare("UPDATE plops SET grants=? WHERE id=?")
    .bind(JSON.stringify([{ id, at: Date.now() }]), plop)
    .run();
  return `plp_k_${id}_${await hmac(env.PLOPLET_SECRET, "key:" + plop + ":" + id)}`;
}

test("an update key follows the plan of the account that made it", async () => {
  await plan("keyed", "active");
  const made = await create("keyed");
  const update = {
    id: made.id,
    write_token: await keyOf(made.id),
    expected_version: 1,
    files: { "index.html": "By key" },
  };
  expect(await post(update).then(read)).toMatchObject({
    status: "ready",
    version: 2,
    retention: "permanent",
    limits: proLimits,
  });
  await plan("keyed", "free");
  const late = await post({ ...update, expected_version: 2, files });
  expect(late.status).toBe(402);
  expect(await read(late)).toMatchObject({ code: "pro_required" });
  expect(await version(made.id)).toBe(2);
});

test("an update of a temporary Plop makes it permanent when its account has Pro", async () => {
  for (const by of ["account", "key"]) {
    const name = "upgraded-" + by;
    const made = await create(name);
    expect(made.retention).toBe("temporary");
    await plan(name, "active");
    const update = {
      id: made.id,
      write_token: by === "key" ? await keyOf(made.id) : agent(name),
      expected_version: 1,
      files,
    };
    // The same files make no version, and the Plop is permanent after it.
    expect(await post(update).then(read)).toMatchObject({
      version: 1,
      retention: "permanent",
      expires_at: null,
      limits: proLimits,
    });
    expect(
      await row("SELECT permanent FROM plops WHERE id=?", made.id),
    ).toEqual({ permanent: 1 });
  }
  // A version with other files does the same.
  const made = await create("upgraded-later");
  await plan("upgraded-later", "active");
  expect(
    await post({
      id: made.id,
      write_token: agent("upgraded-later"),
      expected_version: 1,
      files: { "index.html": "Two" },
    }).then(read),
  ).toMatchObject({ version: 2, retention: "permanent", expires_at: null });
  expect(await row("SELECT permanent FROM plops WHERE id=?", made.id)).toEqual({
    permanent: 1,
  });
});

test("a version holds exactly 100 MiB with Pro, and 20 MiB without it", async () => {
  await plan("sized", "active");
  const ask = (bytes: number, write_token?: string) =>
    post({
      files: {
        "index.html": "hello",
        "data.bin": { sha256: hex(32), size: bytes - 5 },
      },
      retry_key: crypto.randomUUID(),
      ...(write_token && { write_token }),
    });
  for (const [most, token] of [
    [limits.version_bytes, undefined],
    [proLimits.version_bytes, agent("sized")],
  ] as const) {
    const full = await ask(most, token);
    expect(full.status).toBe(202);
    expect(await read(full)).toMatchObject({ status: "pending" });
    const over = await ask(most + 1, token);
    expect(over.status).toBe(413);
    expect(await read(over)).toMatchObject({
      message: `A version is limited to ${most / 1048576} MiB.`,
    });
  }
});

test("each answer names the retention, the limits and the next action", async () => {
  await plan("told", "free");
  const status = async (id: unknown, write_token: unknown) => {
    const res = await post(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "ploplet_status", arguments: { id, write_token } },
      },
      "/mcp",
    );
    const { result } = (await res.json()) as {
      result: { content: { text: string }[] };
    };
    return JSON.parse(result.content[0].text) as Answer;
  };
  const day = 86400000;
  // An anonymous Plop names its latest expiry and the way to a claim.
  const loose = await post({ files }).then(read);
  const temporary = {
    retention: "temporary",
    expires_at: loose.expires_at,
    max_expires_at: new Date(
      Date.parse(String(loose.expires_at)) + 27 * day,
    ).toISOString(),
    limits,
    next_action: expect.stringMatching(/extend it before .* \/v1\/claim\./),
  };
  expect(loose).toMatchObject(temporary);
  expect(await status(loose.id, loose.write_token)).toMatchObject({
    ...temporary,
    id: loose.id,
    url: loose.url,
    version: 1,
  });
  // At the latest expiry, an extension is no use.
  await env.DB.prepare("UPDATE plops SET created=created-? WHERE id=?")
    .bind(27 * day, loose.id)
    .run();
  expect(await status(loose.id, loose.write_token)).toMatchObject({
    max_expires_at: loose.expires_at,
    next_action: expect.stringContaining("at its latest expiry"),
  });
  // The plan of the owner decides about the limits.
  const made = await create("told");
  const mine = () => status(made.id, agent("told"));
  expect(await mine()).toMatchObject({
    limits,
    next_action: expect.stringContaining("With Pro, the owner can keep it"),
  });
  await plan("told", "active");
  expect(await mine()).toMatchObject({
    retention: "temporary",
    limits: proLimits,
    next_action: expect.stringContaining("An update makes it permanent"),
  });
  await post({ id: made.id, write_token: agent("told") }, "/v1/claim");
  const kept = await mine();
  expect(kept).toMatchObject({
    retention: "permanent",
    expires_at: null,
    limits: proLimits,
  });
  expect(kept).not.toHaveProperty("max_expires_at");
  // After the plan, the link stays and an update is refused.
  await plan("told", "free");
  const ended = {
    retention: "permanent",
    expires_at: null,
    limits,
    next_action: expect.stringContaining("needs a confirmed Pro plan"),
  };
  expect(await mine()).toMatchObject(ended);
  expect(
    await post({ id: made.id, write_token: agent("told") }, "/v1/extend").then(
      read,
    ),
  ).toMatchObject(ended);
});

test("an account with Pro keeps its temporary Plop on request", async () => {
  const made = await create("asker");
  const ask = (write_token: string) =>
    post({ id: made.id, write_token }, "/v1/claim");
  const early = await ask(agent("asker"));
  expect(early.status).toBe(402);
  expect(await read(early)).toMatchObject({
    code: "pro_required",
    next_action: `Open ${root}/dashboard to see the plan of the account.`,
  });
  await plan("asker", "active");
  // Only the account itself decides that. It needs the right to update.
  expect((await ask(agent("asker", ["status"]))).status).toBe(404);
  expect((await ask(agent("other"))).status).toBe(404);
  expect((await ask(await keyOf(made.id))).status).toBe(404);
  // A repeat gives the same answer.
  for (let i = 0; i < 2; i++) {
    const kept = await ask(agent("asker")).then(read);
    expect(kept).toEqual({
      status: "kept",
      id: made.id,
      url: made.url,
      version: 1,
      expires_at: null,
    });
  }
});

test("the version limit counts the versions that a Plop keeps", async () => {
  const made = await post({ files }).then(read);
  const auth = { id: made.id, write_token: made.write_token };
  let v = 1;
  for (; v < limits.versions; v++)
    expect(
      (
        await post({
          ...auth,
          expected_version: v,
          files: { "index.html": `<h1>${v + 1}</h1>` },
        })
      ).status,
    ).toBe(200);
  const full = await post({
    ...auth,
    expected_version: v,
    files: { "index.html": "<h1>12</h1>" },
  });
  expect(full.status).toBe(409);
  expect(await full.json()).toMatchObject({
    code: "full",
    next_action: "Create another item.",
  });
  // A removed version makes room for one.
  await env.DB.prepare("DELETE FROM plop_versions WHERE id=? AND version=1")
    .bind(made.id)
    .run();
  expect(
    await post({
      ...auth,
      expected_version: v,
      files: { "index.html": "<h1>12</h1>" },
    }).then(read),
  ).toMatchObject({
    status: "ready",
    version: limits.versions + 1,
  });
});

test("a Plop of an account at its version limit tells how to make room", async () => {
  await plan("full-pro", "active");
  const made = await create("full-pro");
  // Version 1 exists. Add rows up to the Pro limit without publishing each.
  await env.DB.batch(
    Array.from({ length: proLimits.versions - 1 }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO plop_versions(id,version,title,entry,manifest,retry_hash,committed) SELECT id,?,title,entry,manifest,?,committed FROM plop_versions WHERE id=? AND version=1",
      ).bind(i + 2, crypto.randomUUID(), made.id),
    ),
  );
  const update = {
    id: made.id,
    write_token: agent("full-pro"),
    expected_version: proLimits.versions,
    files: { "index.html": "<h1>More</h1>" },
  };
  const full = await post(update);
  expect(full.status).toBe(409);
  expect(await full.json()).toMatchObject({
    code: "full",
    next_action:
      "Export the Plop, or remove an old version on the dashboard, then publish again.",
  });
  await env.DB.prepare("DELETE FROM plop_versions WHERE id=? AND version=1")
    .bind(made.id)
    .run();
  expect(await post(update).then(read)).toMatchObject({
    status: "ready",
    version: proLimits.versions + 1,
  });
});

test("a slow account Worker delays only the request that needs it", async () => {
  await hang("agent", "patient");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const began = Date.now();
    expect((await post({ files })).status).toBe(200);
    expect(Date.now() - began).toBeLessThan(3000);
    const waiting = Date.now();
    const res = await post({
      files,
      write_token: agent("patient"),
      retry_key: crypto.randomUUID(),
    });
    expect(Date.now() - waiting).toBeGreaterThanOrEqual(4500);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "account_unavailable" });
    expect(log.mock.calls).toEqual([
      ["Account call failed:", "agent", "TimeoutError"],
    ]);
  } finally {
    log.mockRestore();
  }
}, 30000);

test("the plan of an account comes from the account Worker", async () => {
  await plan("known", "active");
  await plan("blank", "unknown");
  await plan("off", "down");
  await plan("odd", "nobilling");
  expect(await coverage(env, "known")).toMatchObject({
    plan: { state: "active", price: "annual", history: [] },
    prices: [
      { price: "annual", amount: 5900, currency: "usd" },
      { price: "monthly", amount: 900, currency: "usd", interval: "month" },
    ],
  });
  expect((await coverage(env, "blank")).plan.state).toBe("unknown");
  // A Worker that refuses and a state outside the contract both give `down`.
  expect((await coverage(env, "off")).plan.state).toBe("down");
  expect((await coverage(env, "odd")).plan.state).toBe("down");
});

test("the limits name what Pro changes", async () => {
  expect(await (await SELF.fetch(root + "/v1/limits")).json()).toEqual({
    ...limits,
    pro: {
      version_bytes: proLimits.version_bytes,
      versions: proLimits.versions,
      staged_bytes: proLimits.staged_bytes,
    },
  });
});

test("a browser signs in through the account Worker and comes back with a session", async () => {
  const { target, cookie } = await start();
  expect(target.origin + target.pathname).toBe("https://account.test/signin");
  expect(Object.fromEntries(target.searchParams)).toMatchObject({
    product: "ploplet",
    redirect_uri: root + "/auth/callback",
    code_challenge_method: "S256",
  });
  expect(target.searchParams.get("state")).toMatch(/^[\x21-\x7e]{8,256}$/);
  expect(target.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
  expect(
    await SELF.fetch(root + "/login", { redirect: "manual" }).then((r) =>
      r.headers.get("Set-Cookie"),
    ),
  ).toMatch(
    /^ploplet_signin=[\w.-]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=600$/,
  );
  const state = target.searchParams.get("state");
  // The redirect alone grants nothing.
  const alone = await callback("signer", state);
  expect(alone.status).toBe(403);
  expect(await alone.text()).toContain("Sign in again");
  // A wrong state is refused, also with the proof cookie.
  expect((await callback("signer", "another-state", cookie)).status).toBe(403);
  const done = await callback("signer", state, cookie);
  expect(done.status).toBe(303);
  expect(done.headers.get("Location")).toBe(root + "/dashboard");
  const [session, cleared] = done.headers.getSetCookie();
  expect(session).toMatch(
    /^ploplet_session=[\w.-]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=\d+$/,
  );
  // A session lasts 30 days at most, and the proof ends with the sign-in.
  expect(Number(session.split("Max-Age=")[1])).toBeLessThanOrEqual(30 * 86400);
  expect(cleared).toMatch(/^ploplet_signin=; .*Max-Age=0$/);
  // A code works once.
  expect((await callback("signer", state, cookie)).status).toBe(403);
  // A signed-in browser that starts again goes on at once.
  const again = await SELF.fetch(root + "/login", {
    headers: { Cookie: session.split(";")[0] },
    redirect: "manual",
  });
  expect(again.status).toBe(303);
  expect(again.headers.get("Location")).toBe(root + "/dashboard");
});

test("a sign-in continues only on a page of this site", async () => {
  for (const [at, next] of [
    "//evil.test/x",
    "https://evil.test",
    "/claim/no",
    "/dashboard?x=1",
  ].entries()) {
    const { target, cookie } = await start(next);
    // Each account has one code, and a code works once.
    const done = await callback(
      "goer" + at,
      target.searchParams.get("state"),
      cookie,
    );
    expect(done.headers.get("Location")).toBe(root + "/dashboard");
  }
  const { target, cookie } = await start("/claim/abcdefghijklmnopqrstuv");
  const done = await callback(
    "claimer",
    target.searchParams.get("state"),
    cookie,
  );
  expect(done.headers.get("Location")).toBe(
    root + "/claim/abcdefghijklmnopqrstuv",
  );
});

test("only the signed-in browser can end its session", async () => {
  const make = async (a: string) => {
    const { target, cookie } = await start();
    const done = await callback(a, target.searchParams.get("state"), cookie);
    return done.headers.getSetCookie()[0].split(";")[0];
  };
  const cookie = await make("leaver");
  const form = (cookie: string, csrf: string, origin = root) =>
    SELF.fetch(root + "/logout", {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: cookie,
      },
      body: new URLSearchParams({ csrf }).toString(),
      redirect: "manual",
    });
  const ended = /(?:^|, )ploplet_session=; .*Max-Age=0/;
  // A browser without a session goes home.
  const out = await form("", "none");
  expect(out.status).toBe(303);
  expect(out.headers.get("Location")).toBe(root + "/");
  expect(out.headers.get("Set-Cookie")).toMatch(ended);
  // Another site, and a form without the token of the session, get nothing.
  expect(
    (
      await form(
        cookie,
        await hmac(env.PLOPLET_SECRET, "csrf:" + session("leaver")),
        "https://evil.test",
      )
    ).status,
  ).toBe(404);
  expect((await form(cookie, "wrong")).status).toBe(404);
  const good = await form(
    cookie,
    await hmac(env.PLOPLET_SECRET, "csrf:" + session("leaver")),
  );
  expect(good.status).toBe(303);
  expect(good.headers.get("Location")).toBe(root + "/");
  expect(good.headers.get("Set-Cookie")).toMatch(ended);
});

test("a session asks the account Worker after five minutes, and waits when it does not answer", async () => {
  const a = accounts(env)!;
  const old = {
    sid: session("checker"),
    acct: "checker",
    exp: Date.now() + 86400000,
    chk: Date.now() - 6 * 60000,
  };
  const withCookie = async (s: typeof old) =>
    new Request(root + "/dashboard", {
      headers: { Cookie: await sessionCookie(a, s, false) },
    });
  // A confirmation that is younger than five minutes stands. The Worker
  // hangs here, so a call would cost five seconds.
  await hang("session", "checker");
  const began = Date.now();
  expect(
    (await viewer(env, await withCookie({ ...old, chk: Date.now() }))).state,
  ).toBe("live");
  expect(Date.now() - began).toBeLessThan(3000);
  await hang("");
  const live = await viewer(env, await withCookie(old));
  expect(live).toMatchObject({ state: "live", session: { acct: "checker" } });
  expect(live.state === "live" && live.session.chk).toBeGreaterThanOrEqual(
    Date.now() - 1000,
  );
  await plan("checker", "revoked");
  expect((await viewer(env, await withCookie(old))).state).toBe("out");
  // A check that the Worker refuses pauses the account.
  await plan("checker", "down");
  expect((await viewer(env, await withCookie(old))).state).toBe("paused");
  expect((await viewer(env, await withCookie(old), true)).state).toBe("paused");
  await plan("checker", "free");
  expect(
    (await viewer(env, await withCookie({ ...old, exp: Date.now() - 1 })))
      .state,
  ).toBe("out");
});

test("accounts off: its addresses are unknown and an agent credential gives nothing", async () => {
  // The same bindings without the account Worker.
  const off = { ...env, ACCOUNT: undefined } as typeof env;
  const page = async (path: string) =>
    handle(new Request(root + path), off, new URL(root + path));
  expect((await page("/login"))?.status).toBe(404);
  expect((await page("/auth/callback"))?.status).toBe(404);
  // The dashboard is a page of an account too. Without the account Worker,
  // the site does not know its address.
  expect((await route(new Request(root + "/dashboard"), off)).status).toBe(404);
  const res = await publish(
    off,
    "local",
    { files, write_token: agent("pro"), retry_key: crypto.randomUUID() },
    async () => {},
  );
  expect(res.status).toBe(404);
  expect((await viewer(off, new Request(root + "/dashboard"))).state).toBe(
    "out",
  );
});
