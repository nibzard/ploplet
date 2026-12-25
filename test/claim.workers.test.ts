// ABOUTME: Checks the claim that moves an anonymous Plop to an account: its
// ABOUTME: link, its payment hold, the keep, and what cleanup does with it.
import { hmac } from "../src/core/auth";
import {
  claim,
  claimPage,
  holdLife,
  settle,
  settleHolds,
} from "../src/handlers/keep";
import worker from "../src/index";
import { purge } from "../src/handlers/publish";
import { env, SELF } from "cloudflare:test";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { agent, session, type Plan } from "./account-fake";
import { migrate } from "./migrate";
import { onward, root, signedIn } from "./signin";

type Answer = Record<string, unknown>;
type Row = Record<string, unknown>;
/** The answer of an anonymous publish. */
type Made = Answer & { id: string; write_token: string; url: string };
const read = async (res: Response) => (await res.json()) as Answer;
const post = (body: unknown, path = "/v1/claim") =>
  SELF.fetch(root + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const control = (call: string, body: object) =>
  env.ACCOUNT!.fetch("https://account.internal/v1/" + call, {
    method: "POST",
    body: JSON.stringify(body),
  });
/** Sets the plan of an account in the stand-in. */
const plan = (a: string, p: Plan) => control("__plan", { account: a, plan: p });
const row = (id: unknown) =>
  env.DB.prepare("SELECT * FROM plops WHERE id=?").bind(id).first<Row>();
/** Runs a change on the row of one Plop. The id is the last binding. */
const change = (sql: string, id: unknown, ...values: unknown[]) =>
  env.DB.prepare(sql)
    .bind(...values, id)
    .run();
/** The form token of a signed-in browser. */
const token = (a: string) => hmac(env.PLOPLET_SECRET, "csrf:" + session(a));
const files = { "index.html": "<h1>Hi</h1>" };
const checkout = (a: string) => "https://polar.test/checkout/" + a;
const ticketOf = (url: unknown) => new URL(String(url)).pathname.slice(7);

/** An anonymous Plop, and the claim link that its write token starts. */
async function linked() {
  const made = (await post({ files, title: "Dunes" }, "/v1/publish").then(
    read,
  )) as Made;
  const opened = await post({
    id: made.id,
    write_token: made.write_token,
  }).then(read);
  return {
    made,
    path: new URL(String(opened.url)).pathname,
    ticket: ticketOf(opened.url),
    auth: { id: made.id, write_token: made.write_token },
  };
}

/** Sends the form of a claim page as the signed-in browser `a`. */
async function send(
  a: string,
  cookie: string,
  path: string,
  fields: Record<string, string> = {},
  origin = root,
) {
  const res = await SELF.fetch(root + path, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookie,
    },
    body: new URLSearchParams({ csrf: await token(a), ...fields }).toString(),
    redirect: "manual",
  });
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  return res;
}

/** An account without Pro that claims the Plop and goes to the checkout. */
async function held(name: string) {
  const state = await linked();
  const cookie = await signedIn(name);
  const res = await send(name, cookie, state.path, { price: "annual" });
  expect(await onward(res)).toBe(checkout(name));
  return { ...state, name, cookie };
}

/** Moves the start of a hold to a time at which its checkout ended. */
const over = (id: unknown) =>
  change(
    "UPDATE plops SET hold=? WHERE id=?",
    id,
    Date.now() - holdLife - 3600000,
  );
/** Lets a held Plop look like one that expired an hour after its checkout ended. */
const gone = (id: unknown) =>
  change("UPDATE plops SET expires=? WHERE id=?", id, Date.now() - 60000);

beforeAll(migrate);
// Each test starts inside the claim limit of its network.
beforeEach(() => env.DB.prepare("DELETE FROM rate_buckets").run());

test("the write token starts a claim link, and a newer link ends the older one", async () => {
  const { made, ticket } = await linked();
  // No other credential gives a claim link.
  for (const write_token of [agent("anyone"), "plp_w_" + "0".repeat(64)])
    expect((await post({ id: made.id, write_token })).status).toBe(404);
  const opened = await post({
    id: made.id,
    write_token: made.write_token,
  }).then(read);
  expect(opened).toMatchObject({
    status: "open",
    id: made.id,
    plop_expires_at: made.expires_at,
  });
  expect(String(opened.url)).toMatch(
    new RegExp("^" + root + "/claim/[\\w-]{22}$"),
  );
  expect(Date.parse(String(opened.expires_at))).toBeGreaterThan(
    Date.now() + 29 * 60000,
  );
  // The table holds a hash of the link, not the link.
  expect(await row(made.id)).toMatchObject({
    claim: expect.stringMatching(/^[0-9a-f]{64}$/),
    owner: null,
    hold: null,
  });
  // The first link ended. Nobody took the second: the command line waits.
  expect((await post({ ticket })).status).toBe(404);
  expect(await post({ ticket: ticketOf(opened.url) }).then(read)).toEqual({
    status: "waiting",
    id: made.id,
  });
  // A newer link ends the older one.
  const next = await post({ id: made.id, write_token: made.write_token }).then(
    read,
  );
  expect(next.url).not.toBe(opened.url);
  expect((await post({ ticket: ticketOf(opened.url) })).status).toBe(404);
  // Only the shape of a link has a page.
  expect((await post({ ticket: "not-a-link" })).status).toBe(404);
  expect((await SELF.fetch(root + "/claim/not-a-link")).status).toBe(404);
});

test("the page of a claim link asks for a sign-in, then shows the account, the Plop and the prices", async () => {
  const { made, path } = await linked();
  const out = await SELF.fetch(root + path, { redirect: "manual" });
  expect(out.status).toBe(303);
  expect(out.headers.get("Location")).toBe(
    root + "/login?next=" + encodeURIComponent(path),
  );
  const cookie = await signedIn("shopper");
  const page = await SELF.fetch(root + path, { headers: { Cookie: cookie } });
  expect(page.status).toBe(200);
  const text = await page.text();
  for (const part of [
    "Keep this Plop",
    "shopper@example.test",
    "Dunes",
    "Expires",
    "$59.00 a year",
    "$9.00 a month",
    `<form method="post" action="${path}">`,
    `name="csrf" value="${await token("shopper")}"`,
    'value="annual" checked',
    'value="monthly"',
    "Continue to payment",
  ])
    expect(text).toContain(part);
  // The write token is not on the page. No cache and no search engine keeps it.
  expect(text).not.toContain(made.write_token);
  expect(page.headers.get("Cache-Control")).toBe("no-store");
  expect(page.headers.get("X-Robots-Tag")).toBe("noindex");
  // Another site gets no address of this page. A browser sends the origin
  // of a same-site form only when the policy is not `no-referrer`.
  expect(page.headers.get("Referrer-Policy")).toBe("same-origin");
  // Another site, or a form without its token, gets nothing.
  expect(
    (
      await send(
        "shopper",
        cookie,
        path,
        { price: "annual" },
        "https://evil.test",
      )
    ).status,
  ).toBe(404);
  expect((await send("shopper", cookie, path, { csrf: "wrong" })).status).toBe(
    404,
  );
  expect(await row(made.id)).toMatchObject({ owner: null, hold: null });
});

test("an account with Pro keeps the Plop at once, and the command line gets one update key", async () => {
  await plan("pro-buyer", "active");
  const { made, path, ticket } = await linked();
  const cookie = await signedIn("pro-buyer");
  const done = await send("pro-buyer", cookie, path, { price: "annual" });
  expect(done.status).toBe(303);
  expect(done.headers.get("Location")).toBe(root + "/dashboard?note=kept");
  expect(await row(made.id)).toMatchObject({
    owner: "pro-buyer",
    permanent: 1,
    hold: null,
  });
  // The write token stops, and it starts no more links.
  expect(
    (await post({ id: made.id, write_token: made.write_token })).status,
  ).toBe(404);
  // An open viewer reads that the Plop does not expire.
  expect(await SELF.fetch(String(made.url) + ".json").then(read)).toMatchObject(
    { expires_at: null, version: 1 },
  );
  // The command line gets one update key, one time.
  const kept = await post({ ticket }).then(read);
  expect(kept).toMatchObject({
    status: "kept",
    id: made.id,
    url: made.url,
    version: 1,
    expires_at: null,
  });
  expect(kept.key).toMatch(/^plp_k_[0-9a-f]{16}_[0-9a-f]{64}$/);
  expect(await row(made.id)).toMatchObject({
    claim: null,
    claim_until: null,
    grants: expect.stringContaining(String(kept.key).slice(6, 22)),
  });
  const update = {
    id: made.id,
    expected_version: 1,
    files: { "index.html": "By key" },
  };
  expect(
    await post({ ...update, write_token: kept.key }, "/v1/publish").then(read),
  ).toMatchObject({ status: "ready", version: 2 });
  expect(
    (await post({ id: made.id, write_token: kept.key }, "/v1/delete")).status,
  ).toBe(404);
  expect((await post({ ticket })).status).toBe(404);
});

test("an account without Pro goes to the checkout, and its Plop waits for the payment", async () => {
  const { made, path, ticket, auth, cookie, name } = await held("buyer");
  const state = (await row(made.id))!;
  expect(state).toMatchObject({ owner: name, permanent: 0 });
  expect(state.hold as number).toBeGreaterThanOrEqual(Date.now() - 1000);
  // The Plop lives until its checkout can end. Cleanup waits longer.
  expect(state.expires as number).toBeGreaterThanOrEqual(
    Date.now() + holdLife - 1000,
  );
  expect(state.claim_until as number).toBeGreaterThan(
    Date.now() + 6 * 86400000,
  );
  // The creator can update and extend while the payment waits.
  expect(
    await post(
      { ...auth, expected_version: 1, files: { "index.html": "By writer" } },
      "/v1/publish",
    ).then(read),
  ).toMatchObject({ status: "ready", version: 2 });
  expect(await post(auth, "/v1/extend").then(read)).toMatchObject({
    status: "ready",
  });
  // The creator cannot delete it.
  const refused = await post(auth, "/v1/delete");
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ code: "checkout_open" });
  expect((await SELF.fetch(String(made.url))).status).toBe(200);
  // Another account cannot take the Plop.
  const stranger = await SELF.fetch(root + path, {
    headers: { Cookie: await signedIn("outsider") },
  });
  expect(stranger.status).toBe(409);
  expect(await stranger.text()).toContain("This Plop is kept already.");
  // The page asks to finish the payment. An open checkout gives its link again.
  const page = await SELF.fetch(root + path, { headers: { Cookie: cookie } });
  expect(await page.text()).toContain("Finish payment");
  const finish = await send(name, cookie, path, { price: "annual" });
  expect(await onward(finish)).toBe(checkout(name));
  // A newer link lets the same account reach the checkout again.
  const link = await post(auth).then(read);
  expect(
    await onward(await send(name, cookie, new URL(String(link.url)).pathname)),
  ).toBe(checkout(name));
  expect((await post({ ticket })).status).toBe(404);
  // A later checkout in the same hold does not let the Plop live longer.
  const began = (state.hold as number) - 3600000;
  await change(
    "UPDATE plops SET hold=?, expires=? WHERE id=?",
    made.id,
    began,
    began + holdLife,
  );
  expect(
    await onward(
      await send(name, cookie, new URL(String(link.url)).pathname, {
        price: "annual",
      }),
    ),
  ).toBe(checkout(name));
  expect(await row(made.id)).toMatchObject({
    hold: began,
    expires: began + holdLife,
  });
  // A plan without Pro changes nothing while the checkout can still end.
  await settle(env, name, "free");
  expect(await row(made.id)).toMatchObject({ owner: name, permanent: 0 });
});

test("a confirmed payment keeps the Plop when the account is checked again", async () => {
  const { made, ticket, name } = await held("payer");
  await plan(name, "active");
  await settleHolds(env, Date.now() + 15000);
  expect(await row(made.id)).toMatchObject({
    owner: name,
    permanent: 1,
    hold: null,
  });
  expect(await post({ ticket }).then(read)).toMatchObject({
    status: "kept",
    id: made.id,
    key: expect.stringMatching(/^plp_k_/),
  });
});

test("a payment that did not come gives the Plops back after the checkout ended", async () => {
  // One Plop has life of its own after the hold. The other has none.
  const long = await held("waiter");
  await change(
    "UPDATE plops SET expires=? WHERE id=?",
    long.made.id,
    Date.now() + 2 * 86400000,
  );
  const short = await linked();
  expect(
    await onward(
      await send("waiter", long.cookie, short.path, { price: "annual" }),
    ),
  ).toBe(checkout("waiter"));
  await over(long.made.id);
  await over(short.made.id);
  await gone(short.made.id);
  // A payment that waits, or a plan that is not known, changes nothing.
  for (const state of ["pending", "unknown", "down"] as const)
    await settle(env, "waiter", state);
  expect(await row(long.made.id)).toMatchObject({ owner: "waiter" });
  expect(await row(short.made.id)).toMatchObject({ owner: "waiter" });
  await settle(env, "waiter", "free");
  const back = {
    owner: null,
    hold: null,
    claim: null,
    claim_until: null,
    permanent: 0,
  };
  expect(await row(long.made.id)).toMatchObject(back);
  expect(await row(short.made.id)).toMatchObject(back);
  // The write token works again. A Plop that expired with its checkout is gone.
  expect(
    await post(
      { ...long.auth, expected_version: 1, files },
      "/v1/publish",
    ).then(read),
  ).toMatchObject({ status: "ready" });
  expect(await post(long.auth, "/v1/delete").then(read)).toMatchObject({
    status: "deleted",
  });
  expect((await SELF.fetch(String(short.made.url))).status).toBe(404);
  await purge(env, short.made.id, Date.now());
  expect(await row(short.made.id)).toBeNull();
});

test("cleanup leaves a held Plop alone after it expired, until its hold ends", async () => {
  const { made, name } = await held("keeper");
  const url = String(made.url);
  await over(made.id);
  await gone(made.id);
  await purge(env, made.id, Date.now());
  expect(await row(made.id)).not.toBeNull();
  // No reader sees the Plop, but a late payment still finds it.
  expect((await SELF.fetch(url)).status).toBe(404);
  await plan(name, "active");
  await settleHolds(env, Date.now() + 15000);
  expect(await row(made.id)).toMatchObject({ owner: name, permanent: 1 });
  expect((await SELF.fetch(url)).status).toBe(200);
  // Without a payment, the release lets the cleanup delete the Plop.
  const other = await held("unpaid");
  await over(other.made.id);
  await gone(other.made.id);
  await settle(env, "unpaid", "free");
  await purge(env, other.made.id, Date.now());
  expect(await row(other.made.id)).toBeNull();
});

test("a repeated publish does not touch the files of a held Plop that expired", async () => {
  const sent = { files, title: "Dunes", retry_key: crypto.randomUUID() };
  const made = (await post(sent, "/v1/publish").then(read)) as Made;
  await change(
    "UPDATE plops SET owner=?, hold=? WHERE id=?",
    made.id,
    "late",
    Date.now(),
  );
  await change(
    "UPDATE plops SET expires=1, claim_until=? WHERE id=?",
    made.id,
    Date.now() + 3600000,
  );
  const again = await post(sent, "/v1/publish");
  const stored = await env.FILES.list({ prefix: made.id + "/" });
  expect(stored.objects).toHaveLength(1);
  expect(again.status).toBe(409);
  expect(await read(again)).toMatchObject({ code: "retry_conflict" });
  expect(await row(made.id)).not.toBeNull();
});

test("a checkout that does not start gives the Plop back as it was", async () => {
  await plan("closed", "closed");
  const { made, path } = await linked();
  const before = await row(made.id);
  const cookie = await signedIn("closed");
  const no = await send("closed", cookie, path, { price: "annual" });
  expect(no.status).toBe(503);
  expect(await no.text()).toContain("The payment did not start.");
  expect(await row(made.id)).toMatchObject({
    owner: null,
    hold: null,
    expires: before!.expires,
  });
  // The link works again, and the write token still deletes.
  expect(
    (await SELF.fetch(root + path, { headers: { Cookie: cookie } })).status,
  ).toBe(200);
  expect(
    await post(
      { id: made.id, write_token: made.write_token },
      "/v1/delete",
    ).then(read),
  ).toMatchObject({ status: "deleted" });
});

test("a plan that is not known starts no checkout and changes nothing", async () => {
  const { made, path } = await linked();
  const cookie = await signedIn("doubter");
  for (const state of ["unknown", "down"] as const) {
    await plan("doubter", state);
    const page = await SELF.fetch(root + path, { headers: { Cookie: cookie } });
    expect(page.status).toBe(503);
    expect(await page.text()).toContain(
      "The account service does not answer now.",
    );
  }
  await plan("doubter", "unknown");
  expect(
    (await send("doubter", cookie, path, { price: "annual" })).status,
  ).toBe(503);
  expect(await row(made.id)).toMatchObject({ owner: null, hold: null });
  // Cleanup waits for an expired Plop while the plan of its owner is not
  // known, so that a late payment still finds it.
  const { made: late, name } = await held("waver");
  await over(late.id);
  await gone(late.id);
  await change(
    "UPDATE plops SET claim_until=? WHERE id=?",
    late.id,
    Date.now(),
  );
  await settle(env, name, "unknown");
  expect((await row(late.id))!.claim_until as number).toBeGreaterThan(
    Date.now() + 6 * 86400000,
  );
});

test("an expired Plop has no claim page and no claim to ask about", async () => {
  const { made, path, ticket } = await linked();
  await change(
    "UPDATE plops SET expires=? WHERE id=?",
    made.id,
    Date.now() - 1000,
  );
  expect(
    (
      await SELF.fetch(root + path, {
        headers: { Cookie: await signedIn("late") },
      })
    ).status,
  ).toBe(404);
  expect((await post({ ticket })).status).toBe(404);
  // Cleanup waits until the link ends.
  await purge(env, made.id, Date.now());
  expect(await row(made.id)).not.toBeNull();
  await change(
    "UPDATE plops SET claim_until=? WHERE id=?",
    made.id,
    Date.now() - 1,
  );
  await purge(env, made.id, Date.now());
  expect(await row(made.id)).toBeNull();
});

test("of two accounts that claim one Plop at once, one pays nothing", async () => {
  const { path } = await linked();
  const [one, two] = await Promise.all([signedIn("one"), signedIn("two")]);
  const [first, second] = await Promise.all([
    send("one", one, path, { price: "annual" }),
    send("two", two, path, { price: "annual" }),
  ]);
  const gone = [first, second].filter((r) => r.status === 200);
  expect(gone).toHaveLength(1);
  expect(await onward(gone[0]!)).toMatch(
    /^https:\/\/polar\.test\/checkout\/(one|two)$/,
  );
  const other = [first, second].find((r) => r.status !== 200)!;
  expect(other.status).toBe(409);
  expect(await other.text()).toContain("This Plop changed.");
});

test("a paid Plop that does not save stays on hold until a later run saves it", async () => {
  await plan("saver", "active");
  const { made, path } = await linked();
  const cookie = await signedIn("saver");
  // A database that refuses to make a Plop permanent.
  const broken = new Proxy(env.DB, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (key !== "prepare" || typeof value !== "function") return value;
      return (sql: string) => {
        if (sql.includes("permanent=1")) throw new Error("Not now.");
        return (value as (sql: string) => unknown).call(target, sql);
      };
    },
  });
  const off = { ...env, DB: broken as unknown as D1Database };
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const res = await claimPage(
      off,
      new Request(root + path, {
        method: "POST",
        headers: {
          Origin: root,
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: cookie,
        },
        body: new URLSearchParams({ csrf: await token("saver") }).toString(),
      }),
      new URL(root + path),
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("The Plop is not saved yet.");
    expect(log.mock.calls).toEqual([["Keep failed:", "Error"]]);
    expect(await row(made.id)).toMatchObject({ owner: "saver", permanent: 0 });
    // The cleanup job tries again and tells what failed.
    log.mockClear();
    await settle(off, "saver", "active");
    expect(log.mock.calls).toEqual([
      ["Keep failed:", "Error"],
      ["Hold did not end:", "Error"],
    ]);
    expect(await row(made.id)).toMatchObject({ permanent: 0 });
  } finally {
    log.mockRestore();
  }
  // A run that can save keeps the Plop.
  await settle(env, "saver", "active");
  expect(await row(made.id)).toMatchObject({ permanent: 1, hold: null });
});

test("without the account Worker, a claim link is unknown", async () => {
  const off = { ...env, ACCOUNT: undefined } as typeof env;
  const path = "/claim/" + "a".repeat(22);
  expect(
    (await claimPage(off, new Request(root + path), new URL(root + path)))
      .status,
  ).toBe(404);
  expect(
    (await claim(off, "local", { ticket: "a".repeat(22) }, async () => {}))
      .status,
  ).toBe(404);
});

/** Publishes as an agent of the account `a`, and sets the time to the expiry. */
async function ending(a: string, left: number) {
  const made = (await post(
    { files, title: "Dunes", write_token: agent(a) },
    "/v1/publish",
  ).then(read)) as Made;
  await change(
    "UPDATE plops SET expires=? WHERE id=?",
    made.id,
    Date.now() + left,
  );
  return made;
}
const clean = () => worker.scheduled({} as ScheduledController, env);
const status = async (made: Made) =>
  (await SELF.fetch(String(made.url))).status;

test("cleanup makes the Plops of a payer permanent before they expire, without a look at the dashboard", async () => {
  const soon = await ending("absent", 5 * 60000);
  const later = await ending("absent", 48 * 3600000);
  const free = await ending("absent-free", 5 * 60000);
  await plan("absent", "active");
  await clean();
  for (const made of [soon, later])
    expect(await row(made.id)).toMatchObject({ owner: "absent", permanent: 1 });
  expect(await row(free.id)).toMatchObject({ permanent: 0 });
});

test("cleanup deletes an expired Plop of an account only when its plan is Free", async () => {
  // A Plop that its owner or a takedown removed.
  const hidden = await ending("end-down", 0);
  await change("UPDATE plops SET expires=0 WHERE id=?", hidden.id);
  const made: Record<string, Made> = {};
  for (const state of ["free", "pending", "unknown", "down"] as const) {
    made[state] = await ending("end-" + state, -1000);
    await plan("end-" + state, state);
  }
  await clean();
  expect(await row(made.free.id)).toBeNull();
  // A deleted Plop does not wait for the plan.
  expect(await row(hidden.id)).toBeNull();
  for (const state of ["pending", "unknown", "down"]) {
    expect(await row(made[state].id), state).toMatchObject({ permanent: 0 });
    expect(await status(made[state]), state).toBe(404);
  }
  // A payment that Polar confirms late brings the Plop back with its files.
  await plan("end-pending", "active");
  // A checkout without a payment ends the wait.
  await plan("end-unknown", "free");
  // No Plop waits for more than seven days.
  await change(
    "UPDATE plops SET expires=? WHERE id=?",
    made.down.id,
    Date.now() - 7 * 86400000 - 1000,
  );
  await clean();
  expect(await row(made.pending.id)).toMatchObject({ permanent: 1 });
  expect(await status(made.pending)).toBe(200);
  expect(await row(made.unknown.id)).toBeNull();
  expect(await row(made.down.id)).toBeNull();
});
