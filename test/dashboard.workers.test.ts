// ABOUTME: Checks the dashboard: the list of the Plops of an account and its
// ABOUTME: pages, who may act on a Plop, and each action on a Plop and a plan.
import { env, SELF } from "cloudflare:test";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { sessionCookie } from "../src/core/account";
import { hmac } from "../src/core/auth";
import { accounts } from "../src/handlers/account";
import { sweep } from "../src/index";
import type { Env } from "../src/index";
import { route } from "../src/routes";
import { agent, session, type Plan } from "./account-fake";
import { migrate } from "./migrate";
import { onward, root, signedIn } from "./signin";

type Answer = Record<string, unknown>;
/** The answer of a publish. Only an anonymous Plop has a write token. */
type Made = Answer & {
  id: string;
  write_token?: string;
  url: string;
  expires_at?: string;
};
type Asset = { path: string; digest: string; size: number };
type Row = {
  id: string;
  slug: string;
  owner: string | null;
  permanent: number;
  hold: number | null;
  grants: string;
};
const read = async (res: Response) => (await res.json()) as Answer;
/** Sends JSON to the API of the command line. */
const api = (body: unknown, path: string) =>
  SELF.fetch(root + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const publish = (body: unknown) => api(body, "/v1/publish").then(read);
const slugOf = (made: Made) => new URL(made.url).pathname.slice(1);
/** The code of an answer of the API: the state of a success, or the error. */
const codeOf = (answer: Answer) => String(answer.code ?? answer.status);
/** Publishes a folder. With `a`, the publisher is an agent of that account. Without it, the creator is anonymous. */
const make = (title: string, files: Record<string, string>, a?: string) =>
  publish({
    files,
    title,
    ...(a && { write_token: agent(a) }),
  }) as Promise<Made>;
/** Publishes `files` as the next version of a Plop. `key` is the credential of the publisher. */
const revise = (
  key: string,
  made: Made,
  version: number,
  files: Record<string, string>,
) =>
  publish({ id: made.id, write_token: key, expected_version: version, files });
const get = (path: string, cookie?: string) =>
  SELF.fetch(root + path, {
    headers: cookie ? { Cookie: cookie } : {},
    redirect: "manual",
  });
const page = async (path: string, cookie: string) =>
  (await get(path, cookie)).text();
const control = (call: string, body: object) =>
  env.ACCOUNT!.fetch("https://account.internal/v1/" + call, {
    method: "POST",
    body: JSON.stringify(body),
  });
/** Sets the plan of an account in the stand-in. `details` completes the plan. */
const plan = (a: string, p: Plan, details?: object) =>
  control("__plan", { account: a, plan: p, ...(details && { details }) });
/** The form token of a signed-in browser. */
const token = (a: string) => hmac(env.PLOPLET_SECRET, "csrf:" + session(a));
const checkout = (a: string) => "https://polar.test/checkout/" + a;
const row = (id: unknown) =>
  env.DB.prepare("SELECT * FROM plops WHERE id=?").bind(id).first<Row>();
/** The manifests of the versions of a Plop, the oldest version first. */
const versions = async (id: string) =>
  (
    await env.DB.prepare(
      "SELECT manifest FROM plop_versions WHERE id=? ORDER BY version",
    )
      .bind(id)
      .all<{ manifest: string }>()
  ).results.map((v) => v.manifest);
const digests = (manifest: string) =>
  (JSON.parse(manifest) as Asset[]).map((f) => f.digest);
const sha = async (data: string) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data)),
    ),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
/** The stored files of a Plop, by name and in order. */
const stored = async (id: string) => {
  const names: string[] = [];
  let cursor: string | undefined;
  while (true) {
    const found = await env.FILES.list({ prefix: id + "/", cursor });
    names.push(...found.objects.map((o) => o.key));
    if (!found.truncated) return names.sort();
    cursor = found.cursor;
  }
};
/** The row of the Plop at `slug` in a page of a list. */
const partOf = (html: string, slug: string) =>
  html
    .split('<li class="plop">')
    .slice(1)
    .find((part) => part.includes(`href="/${slug}"`))!
    .split("</li>")[0];
/** The path and the query of the address that a redirect names. */
const where = (res: Response) => {
  const at = new URL(res.headers.get("Location")!);
  return at.pathname + at.search;
};
/** A date in words as the dashboard prints it. */
const day = (at: number) =>
  new Date(at).toLocaleDateString("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  });
/** Lets the next change get a later time. */
const pause = () => new Promise((done) => setTimeout(done, 5));

/** Signs in as `a` once. The sign-in code of an account works once. */
const sessions = new Map<string, Promise<string>>();
const browser = (a: string) => {
  let cookie = sessions.get(a);
  if (!cookie) sessions.set(a, (cookie = signedIn(a)));
  return cookie!;
};
/** Sends a form of the dashboard as the signed-in browser `a`. `fields` can replace the form token. */
async function send(
  a: string,
  path: string,
  fields: Record<string, string> = {},
  origin = root,
) {
  const res = await SELF.fetch(root + path, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: await browser(a),
    },
    body: new URLSearchParams({ csrf: await token(a), ...fields }).toString(),
    redirect: "manual",
  });
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  return res;
}
/** A form of the signed-in browser `a`, for a request through `trace`. */
const formOf = async (a: string, fields: Record<string, string> = {}) => ({
  method: "POST",
  headers: {
    Origin: root,
    "Content-Type": "application/x-www-form-urlencoded",
  },
  body: new URLSearchParams({ csrf: await token(a), ...fields }).toString(),
});

// A recorder takes the place of the Analytics Engine binding.
type Point = { indexes: string[]; blobs: string[]; doubles: number[] };
let points: Point[] = [];
const recorded = {
  ...env,
  METRICS: { writeDataPoint: (point: Point) => points.push(point) },
} as unknown as Env;
/** Sends a request through the Worker as the browser of `cookie`, with the recorder in place. */
const trace = (path: string, cookie: string, init: RequestInit = {}) =>
  route(
    new Request(root + path, {
      ...init,
      headers: { Cookie: cookie, ...(init.headers as object) },
    }),
    recorded,
  );

const files = { "index.html": "<h1>Hi</h1>" };

beforeAll(migrate);
// Each test starts inside the limits of its network.
beforeEach(() => env.DB.prepare("DELETE FROM rate_buckets").run());

test("the list shows each Plop of the account, the latest change first, with its facts and its actions", async () => {
  await plan("skipper", "active");
  const kept = await make("Kept", { "index.html": "<h1>One</h1>" }, "skipper");
  await pause();
  const changed = {
    "index.html": "<h1>Two</h1>",
    "about.txt": "x".repeat(2000),
  };
  expect(codeOf(await revise(agent("skipper"), kept, 1, changed))).toBe(
    "ready",
  );
  await env.DB.prepare("UPDATE plops SET lock=? WHERE id=?")
    .bind("set", kept.id)
    .run();
  await plan("skipper", "free");
  await pause();
  const brief = await make("Brief", files, "skipper");
  const away = await make("Away", files, "intruder");
  const res = await get("/dashboard", await browser("skipper"));
  const html = await res.text();
  const token_ = await token("skipper");
  const at = "/dashboard/plops/" + brief.id;

  expect(res.status).toBe(200);
  // The latest change comes first. A Plop of another account is not there.
  expect(html.indexOf(`href="/${slugOf(brief)}"`)).toBeLessThan(
    html.indexOf(`href="/${slugOf(kept)}"`),
  );
  expect(html).not.toContain(slugOf(away));
  const fresh = partOf(html, slugOf(brief));
  const saved = partOf(html, slugOf(kept));
  expect(fresh).toContain(`<h3><a href="/${slugOf(brief)}">Brief</a></h3>`);
  expect(fresh).toContain(
    `<span class="addr">127.0.0.1:8787/${slugOf(brief)}</span>`,
  );
  expect(fresh).toMatch(
    /<span>Updated [A-Z][a-z]{2} \d+, \d{4}, \d+:\d\d [AP]M UTC<\/span><span>1 version<\/span>/,
  );
  expect(fresh).toContain(
    `<span>${files["index.html"]!.length} B</span><span>Expires ${day(Date.parse(brief.expires_at!))}</span><span>No password</span>`,
  );
  expect(saved).toContain(">Kept</a></h3>");
  expect(saved).toContain(
    `<span>2 versions</span><span>${Math.round(2012 / 1024)} KiB</span><span>Permanent</span><span>Password set</span>`,
  );
  // Each action is there. Delete asks first.
  expect(fresh).toContain(
    `<div class="acts"><a class="act" href="/${slugOf(brief)}">Open</a><button type="button" class="act" data-copy="${root}/${slugOf(brief)}">Copy link</button><a class="act" href="${at}/export">Download</a><form method="post" action="${at}/keep"><input type="hidden" name="csrf" value="${token_}"><button class="act">Keep</button></form><a class="act" href="${at}">Manage</a>`,
  );
  expect(fresh).toContain(
    `<details><summary class="danger act">Delete</summary><div class="ask"><p>This removes every version and every file of the Plop for good. Download it first if you want a copy.</p><form method="post" action="${at}/delete"><input type="hidden" name="csrf" value="${token_}"><button class="danger">Delete this Plop</button></form></div></details>`,
  );
  // The page names the account, and signs out and exports.
  expect(html).toContain("Signed in as <b>skipper@example.test</b>");
  expect(html).toContain(
    `<form method="post" action="/logout"><input type="hidden" name="csrf" value="${token_}"><button class="btn secondary">Sign out</button></form>`,
  );
  expect(html).toContain(
    '<a class="btn secondary" href="/dashboard/export">Export all</a>',
  );
  // The plan is Free. The page shows the offer, each price and the day of the next charge.
  expect(html).toContain("<h2>You are on Free</h2>");
  for (const offer of [
    "Permanent Plops without a fixed count",
    "A password for each Plop",
    "100 MiB and 50 versions for each Plop",
    "Updates from any machine or CI runner",
    "A full export at any time, also after a cancellation",
    "Upgrade to Pro",
    '<input type="radio" name="price" value="annual" checked>$59.00 a year',
    '<input type="radio" name="price" value="monthly">$9.00 a month',
  ])
    expect(html).toContain(offer);
  const year = new Date();
  year.setUTCFullYear(year.getUTCFullYear() + 1);
  const month = new Date();
  month.setUTCMonth(month.getUTCMonth() + 1);
  expect(html).toContain(
    `yearly on <b>${day(year.getTime())}</b>, monthly on <b>${day(month.getTime())}</b>`,
  );
  // The page stays out of caches, and holds no credential and no file name.
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
  // A page with forms sends `same-origin`: a browser sends `Origin: null`
  // for each form of a page with `no-referrer`, and the forms stop working.
  expect(res.headers.get("Referrer-Policy")).toBe("same-origin");
  // The meta element sets the policy of the document again, so it agrees.
  expect(html).toContain('<meta name="referrer" content="same-origin">');
  // A public page keeps its policy: no other site learns the address of a Plop.
  expect(await (await get("/")).text()).toContain(
    '<meta name="referrer" content="no-referrer">',
  );
  for (const secret of ["plp_w_", "lwa_", "plp_k_", "index.html", "about.txt"])
    expect(html).not.toContain(secret);
});

test("the list pages through every Plop of the account, and an address past the last page starts again", async () => {
  // One hundred twenty Plops go straight into the tables. The last one is the latest change.
  const base = Date.UTC(2026, 11, 24);
  const rows = Array.from({ length: 120 }, (_, i) => {
    const id = crypto.randomUUID();
    return [
      env.DB.prepare(
        "INSERT INTO plops (id,write_hash,expires,slug,created,updated,owner,permanent) VALUES (?1,'none',0,?2,?3,?4,'sorter',1)",
      ).bind(id, `page-${i}`, base, base + i),
      env.DB.prepare(
        "INSERT INTO plop_versions (id,version,title,entry,manifest,retry_hash,committed) VALUES (?1,1,?2,'index.html','[]',?3,?3)",
      ).bind(id, `Plop ${i}`, base + i),
    ];
  }).flat();
  await env.DB.batch(rows);
  const cookie = await browser("sorter");
  const one = await page("/dashboard", cookie);
  expect(one.split('<li class="plop">')).toHaveLength(51);
  expect(one).toContain('<h3><a href="/page-119">Plop 119</a></h3>');
  expect(one).not.toContain("Plop 69</a>");
  expect(one).toContain("<span>Page 1 of 3</span>");
  expect(one).not.toContain('rel="prev"');
  expect(one).toContain('<a href="/dashboard?page=2" rel="next">Older</a>');
  const two = await page("/dashboard?page=2", cookie);
  expect(two.split('<li class="plop">')).toHaveLength(51);
  expect(two).toContain("Plop 69</a>");
  expect(two).not.toContain("Plop 70</a>");
  expect(two).not.toContain("Plop 19</a>");
  expect(two).toContain('<a href="/dashboard?page=1" rel="prev">Newer</a>');
  expect(two).toContain('<a href="/dashboard?page=3" rel="next">Older</a>');
  const three = await page("/dashboard?page=3", cookie);
  expect(three.split('<li class="plop">')).toHaveLength(21);
  expect(three).toContain('<h3><a href="/page-0">Plop 0</a></h3>');
  expect(three).toContain("<span>Page 3 of 3</span>");
  expect(three).not.toContain('rel="next"');
  // A page past the last one starts again at the first page.
  const past = await get("/dashboard?page=4", cookie);
  expect(past.status).toBe(303);
  expect(past.headers.get("Location")).toBe(root + "/dashboard");
  // Each other page number is the first page.
  for (const asked of ["0", "abc", "-2", "1.5"]) {
    const html = await page(`/dashboard?page=${asked}`, cookie);
    expect(html.split('<li class="plop">'), asked).toHaveLength(51);
    expect(html, asked).toContain("<span>Page 1 of 3</span>");
  }
});

test("an empty account, a list that did not load, and an account service that does not answer give different pages", async () => {
  // The account has no Plop. The page says how to get one.
  const empty = await page("/dashboard", await browser("quiet"));
  expect(empty).toContain("<h2>You have no Plops here yet</h2>");
  expect(empty).toContain("<code>ploplet login</code>");
  expect(empty).toContain("<code>ploplet keep &lt;link&gt;</code>");
  expect(empty).not.toContain("did not load");
  // The list did not load. The page and the log hold no detail of the error.
  points = [];
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  const failed = await route(
    new Request(root + "/dashboard", {
      headers: { Cookie: await browser("quiet") },
    }),
    {
      ...recorded,
      DB: {
        prepare: () => {
          throw new Error("/srv/secret/index.html");
        },
      },
    } as unknown as Env,
  );
  expect(spy.mock.calls).toEqual([["Dashboard failed:", "Error"]]);
  spy.mockRestore();
  expect(failed.status).toBe(503);
  const text = await failed.text();
  expect(text).toContain("Your Plops did not load.");
  expect(text).toContain(
    "Your Plops are safe. The list did not load this time.",
  );
  expect(text).toContain(
    '<a class="btn primary" href="/dashboard">Try again</a>',
  );
  expect(text).not.toContain("srv");
  expect(text).not.toContain("no Plops here yet");
  expect(points.map((p) => p.blobs)).toEqual([
    [
      "dashboard",
      "no",
      "",
      "",
      expect.stringMatching(/^[0-9a-f]{32}$/),
      "",
      "web",
    ],
  ]);
  // The account Worker does not answer. A browser with an old answer waits.
  const cookie = await browser("outofreach");
  await plan("outofreach", "down");
  const stale = await sessionCookie(
    accounts(env)!,
    {
      sid: session("outofreach"),
      acct: "outofreach",
      exp: Date.now() + 86400000,
      chk: Date.now() - 6 * 60000,
    },
    false,
  );
  const old = await get("/dashboard", stale);
  expect(old.status).toBe(503);
  expect(await old.text()).toContain(
    "The account service does not answer now.",
  );
  // A browser that asked now gets its list, and a plan that is not known.
  const res = await get("/dashboard", cookie);
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain("<h2>Your plan is not available now</h2>");
  expect(html).toContain(
    "The account service does not answer. Your Plops are safe.",
  );
  expect(html).toContain(
    `<form method="post" action="/dashboard/check"><input type="hidden" name="csrf" value="${await token("outofreach")}"><button class="secondary">Check again</button></form>`,
  );
  expect(html).not.toContain("Upgrade to Pro");
  expect(html).not.toContain("did not load");
});

test("each request about a Plop needs the account that owns it, and each form needs this site and its session", async () => {
  const mine = await make("Mine", files, "skipper");
  const at = "/dashboard/plops/" + mine.id;
  // Another account gets the answer for a Plop that is not there, each time.
  for (const path of [
    at,
    `${at}/export`,
    "/dashboard/plops/" + crypto.randomUUID(),
  ])
    expect((await get(path, await browser("intruder"))).status, path).toBe(404);
  for (const path of [
    `${at}/delete`,
    `${at}/keys`,
    `${at}/revoke`,
    `${at}/versions/1/remove`,
  ])
    expect((await send("intruder", path)).status, path).toBe(404);
  expect(await page("/dashboard", await browser("intruder"))).not.toContain(
    ">Mine</a>",
  );
  // A form from another site, without this browser, or in another format changes nothing.
  const skipper = await browser("skipper");
  const body = new URLSearchParams({ csrf: await token("skipper") }).toString();
  const post = (headers: Record<string, string>) =>
    SELF.fetch(root + `${at}/delete`, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
    });
  const signed = {
    Cookie: skipper,
    "Content-Type": "application/x-www-form-urlencoded",
  };
  for (const headers of [
    { ...signed, Origin: "https://other.test" },
    { ...signed, Origin: root, Cookie: await browser("intruder") },
    { ...signed, Origin: root, "Content-Type": "text/plain" },
    signed,
  ])
    expect((await post(headers)).status).toBe(404);
  expect((await send("skipper", `${at}/delete`, { csrf: "nope" })).status).toBe(
    404,
  );
  // A browser that is not signed in goes to the sign-in page.
  for (const path of ["/dashboard", at, `${at}/export`, "/dashboard/export"]) {
    const res = await get(path);
    expect(res.status, path).toBe(303);
    expect(res.headers.get("Location"), path).toBe(
      `${root}/login?next=${encodeURIComponent(path)}`,
    );
  }
  const out = await post({
    Origin: root,
    "Content-Type": "application/x-www-form-urlencoded",
  });
  expect(out.status).toBe(303);
  expect(out.headers.get("Location")).toBe(
    `${root}/login?next=${encodeURIComponent("/dashboard")}`,
  );
  expect(await row(mine.id)).toMatchObject({ owner: "skipper" });
  // The owner downloads its Plop from the dashboard.
  const zip = await get(`${at}/export`, skipper);
  expect(zip.status).toBe(200);
  await zip.arrayBuffer();
  // A Plop that expired left the dashboard.
  await env.DB.prepare("UPDATE plops SET expires=? WHERE id=?")
    .bind(Date.now() - 1000, mine.id)
    .run();
  expect((await get(at, skipper)).status).toBe(404);
  expect((await get(`${at}/export`, skipper)).status).toBe(404);
  expect(await page("/dashboard", skipper)).not.toContain(slugOf(mine));
});

test("Delete removes a Plop after its confirmation. A Plop that waits for its payment stays", async () => {
  const gone = await make("Gone", files, "skipper");
  const at = "/dashboard/plops/" + gone.id;
  const cookie = await browser("skipper");
  // A GET on the address of the form changes nothing.
  expect((await get(`${at}/delete`, cookie)).status).toBe(404);
  expect(await row(gone.id)).not.toBeNull();
  const res = await send("skipper", `${at}/delete`);
  expect(res.status).toBe(303);
  expect(res.headers.get("Location")).toBe(root + "/dashboard?note=deleted");
  expect(await row(gone.id)).toBeNull();
  expect(await stored(gone.id)).toEqual([]);
  expect(
    (await env.DB.prepare("SELECT COUNT(*) AS n FROM plop_versions WHERE id=?")
      .bind(gone.id)
      .first<{ n: number }>())!.n,
  ).toBe(0);
  expect((await get("/" + slugOf(gone))).status).toBe(404);
  const after = await page(where(res), cookie);
  expect(after).toContain("The Plop is deleted.");
  expect(after).not.toContain(slugOf(gone));
  // A Plop that waits for its payment asks for patience, not for a deletion.
  const waiting = await make("Waiting", files, "skipper");
  const waits = "/dashboard/plops/" + waiting.id;
  await env.DB.prepare("UPDATE plops SET hold=? WHERE id=?")
    .bind(Date.now(), waiting.id)
    .run();
  const list = partOf(await page("/dashboard", cookie), slugOf(waiting));
  expect(list).toContain("<span><b>Payment pending</b></span>");
  expect(list).toContain(
    `<form method="post" action="/dashboard/check"><input type="hidden" name="csrf" value="${await token("skipper")}"><button class="act">Check again</button></form>`,
  );
  expect(list).not.toContain('class="danger"');
  const one = await page(waits, cookie);
  expect(one).toContain(
    "<b>Payment pending.</b> The Plop waits for its payment.",
  );
  expect(one).not.toContain('class="danger"');
  const refused = await send("skipper", `${waits}/delete`);
  expect(refused.headers.get("Location")).toBe(
    root + "/dashboard?note=waiting",
  );
  expect(await page(where(refused), cookie)).toContain(
    "The Plop waits for its payment. It can be deleted when the payment ends.",
  );
  expect(await row(waiting.id)).toMatchObject({ hold: expect.any(Number) });
  // Download stays free during the wait.
  const zip = await get(`${waits}/export`, cookie);
  expect(zip.status).toBe(200);
  await zip.arrayBuffer();
});

test("Keep makes a temporary Plop permanent when the account has Pro", async () => {
  const made = await make("Dunes", files, "dash-keeper");
  const at = `/dashboard/plops/${made.id}`;
  const cookie = await browser("dash-keeper");
  const keep = async () => where(await send("dash-keeper", at + "/keep"));
  const button = `action="${at}/keep"`;
  expect(await page("/dashboard", cookie)).toContain(button);
  expect(await keep()).toBe(`${at}?note=upgrade`);
  await plan("dash-keeper", "unknown");
  expect(await keep()).toBe(`${at}?note=down`);
  expect(await row(made.id)).toMatchObject({ permanent: 0 });
  await plan("dash-keeper", "active");
  expect(await keep()).toBe(`${at}?note=permanent`);
  expect(await row(made.id)).toMatchObject({ permanent: 1 });
  const after = await page(at + "?note=permanent", cookie);
  expect(after).toContain("The Plop is permanent. It stays at its link.");
  expect(after).not.toContain(button);
  // A Plop that waits for its payment has no such button.
  await env.DB.prepare("UPDATE plops SET permanent=0, hold=? WHERE id=?")
    .bind(Date.now(), made.id)
    .run();
  expect(await page(at, cookie)).not.toContain(button);
});

test("an update key is shown one time, lets an agent update and export, and stops when it is revoked", async () => {
  await plan("keysmith", "active");
  const mine = await make("Keyed", files, "keysmith");
  const at = "/dashboard/plops/" + mine.id;
  const pattern = /<code>(plp_k_[0-9a-f]{16}_[0-9a-f]{64})<\/code>/;
  const keyOf = async () => {
    const res = await send("keysmith", `${at}/keys`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    return pattern.exec(await res.text())![1];
  };
  const first = await keyOf();
  const shown = await page(at, await browser("keysmith"));
  expect(shown).toContain(
    `<form method="post" action="${at}/keys"><input type="hidden" name="csrf" value="${await token("keysmith")}"><button class="secondary">Make update key</button></form>`,
  );
  expect(shown).not.toContain(first);
  // Only the identifier of each key is stored, never its secret part.
  const saved = (await row(mine.id))!.grants;
  expect(JSON.parse(saved)).toMatchObject([{ id: first.slice(6, 22) }]);
  expect(saved).not.toContain(first.slice(23));
  // The key updates and exports. It cannot delete.
  expect(
    codeOf(await revise(first, mine, 1, { "index.html": "<h1>By key</h1>" })),
  ).toBe("ready");
  const zip = await api({ id: mine.id, write_token: first }, "/v1/export");
  expect(zip.status).toBe(200);
  await zip.arrayBuffer();
  expect(
    (await api({ id: mine.id, write_token: first }, "/v1/delete")).status,
  ).toBe(404);
  // A second key works on its own.
  const second = await keyOf();
  // A key that is not there changes nothing.
  const none = await send("keysmith", `${at}/revoke`, { key: "0".repeat(16) });
  expect(none.headers.get("Location")).toBe(`${root}${at}?note=unchanged`);
  expect(JSON.parse((await row(mine.id))!.grants)).toHaveLength(2);
  // A revoked key stops at once. The other key stays.
  const cut = await send("keysmith", `${at}/revoke`, {
    key: first.slice(6, 22),
  });
  expect(cut.headers.get("Location")).toBe(`${root}${at}?note=key`);
  expect(JSON.parse((await row(mine.id))!.grants)).toMatchObject([
    { id: second.slice(6, 22) },
  ]);
  expect(await page(where(cut), await browser("keysmith"))).toContain(
    "The key is revoked. An agent that holds it cannot update this Plop anymore.",
  );
  expect(codeOf(await revise(first, mine, 2, files))).toBe("not_found");
  expect(
    (await api({ id: mine.id, write_token: first }, "/v1/export")).status,
  ).toBe(404);
  expect(
    codeOf(await revise(second, mine, 2, { "index.html": "<h1>Again</h1>" })),
  ).toBe("ready");
  await send("keysmith", `${at}/revoke`, { key: second.slice(6, 22) });
  expect((await row(mine.id))!.grants).toBe("[]");
});

test("an old version can be removed, and its private files go at the next cleanup. A full Plop makes room that way", async () => {
  const key = agent("trimmer");
  const mine = await make(
    "Trimmed",
    { "index.html": "One", "only-old.txt": "gone" },
    "trimmer",
  );
  const second = { "index.html": "Two", "both.txt": "kept" };
  const third = { ...second, "new.txt": "latest" };
  expect(codeOf(await revise(key, mine, 1, second))).toBe("ready");
  expect(codeOf(await revise(key, mine, 2, third))).toBe("ready");
  const at = "/dashboard/plops/" + mine.id;
  const cookie = await browser("trimmer");
  const before = (await versions(mine.id)).map(digests);
  expect(before).toHaveLength(3);
  expect(await stored(mine.id)).toHaveLength(5);
  const html = await page(at, cookie);
  const token_ = await token("trimmer");
  expect(html).toContain(
    `<h2>Versions</h2><p class="muted">This Plop keeps 3 of 10 versions.`,
  );
  expect(html).not.toContain("It is full:");
  const parts = html.split('<li class="plop">').slice(1);
  expect(parts).toHaveLength(3);
  expect(parts[0]).toContain(
    '<h3>Version 3</h3><p class="meta"><span>Current</span><span>13 B</span><span>3 files</span>',
  );
  expect(parts[0]).not.toContain("Remove");
  for (const [part, version] of [
    [parts[1], 2],
    [parts[2], 1],
  ] as const)
    expect(part).toContain(
      `<form method="post" action="${at}/versions/${version}/remove"><input type="hidden" name="csrf" value="${token_}"><button class="danger">Remove version ${version}</button></form>`,
    );
  // The current version stays. A version that is not there gives nothing.
  expect((await send("trimmer", `${at}/versions/3/remove`)).status).toBe(404);
  expect((await send("trimmer", `${at}/versions/9/remove`)).status).toBe(404);
  expect(await versions(mine.id)).toHaveLength(3);
  // Remove version 1. The other versions keep their files.
  const res = await send("trimmer", `${at}/versions/1/remove`);
  expect(res.headers.get("Location")).toBe(`${root}${at}?note=version`);
  expect((await versions(mine.id)).map(digests)).toEqual([
    before[1],
    before[2],
  ]);
  // A row that ended stands in for each file that no version keeps.
  const marks = await env.DB.prepare(
    "SELECT id,digest,size,expires FROM uploads WHERE id=? ORDER BY digest",
  )
    .bind(mine.id)
    .all();
  expect(marks.results).toEqual(
    [
      { id: mine.id, digest: await sha("One"), size: 3, expires: 0 },
      { id: mine.id, digest: await sha("gone"), size: 4, expires: 0 },
    ].sort((a, b) => a.digest.localeCompare(b.digest)),
  );
  // Nothing is gone before the cleanup ran. The link shows the current version.
  expect(await stored(mine.id)).toHaveLength(5);
  expect(await page(at, cookie)).toContain("This Plop keeps 2 of 10 versions.");
  expect((await get("/" + slugOf(mine))).status).toBe(200);
  await sweep(env, Date.now() + 25000);
  const live = [...new Set([before[1]!, before[2]!].flat())].sort();
  expect(await stored(mine.id)).toEqual(live.map((d) => mine.id + "/" + d));
  expect(
    (await env.DB.prepare("SELECT COUNT(*) AS n FROM uploads WHERE id=?")
      .bind(mine.id)
      .first<{ n: number }>())!.n,
  ).toBe(0);
  // Ten Free versions fill the Plop. Publish needs room then, and a removed version gives it.
  let version = 3;
  for (let n = 4; n <= 11; n++) {
    const next = { ...third, [`file-${n}.txt`]: String(n) };
    expect(codeOf(await revise(key, mine, version, next))).toBe("ready");
    version++;
  }
  const more = { ...third, "file-12.txt": "12" };
  expect(await revise(key, mine, version, more)).toMatchObject({
    code: "full",
  });
  expect(await page(at, cookie)).toContain(
    "This Plop keeps 10 of 10 versions. It is full: download it, then remove an old version to make room for a new one.",
  );
  await send("trimmer", `${at}/versions/2/remove`);
  expect(codeOf(await revise(key, mine, version, more))).toBe("ready");
  expect(await versions(mine.id)).toHaveLength(10);
});

test("the plan of the account says what comes next, and each change of it goes through the account Worker", async () => {
  const end = Date.UTC(2027, 11, 24);
  // Free: a checkout starts at the payment provider. An open one gives its link again.
  await plan("undecided", "free");
  const first = await send("undecided", "/dashboard/checkout", {
    price: "monthly",
  });
  expect(await onward(first)).toBe(checkout("undecided"));
  const again = await send("undecided", "/dashboard/checkout", {
    price: "annual",
  });
  expect(await onward(again)).toBe(checkout("undecided"));
  const cookie = await browser("undecided");
  // A price that is not on sale starts nothing.
  const none = await send("undecided", "/dashboard/checkout", {
    price: "nope",
  });
  expect(none.headers.get("Location")).toBe(root + "/dashboard?note=checkout");
  expect(await page("/dashboard?note=checkout", cookie)).toContain(
    "The payment did not start. Nothing was paid. Try again in a moment.",
  );
  // The payment is not confirmed.
  await plan("undecided", "pending", { price: "annual" });
  const wait = await page("/dashboard", cookie);
  const token_ = await token("undecided");
  for (const part of [
    "<h2>Payment pending</h2>",
    "Nothing is lost: your Plop waits for it.",
    `<form method="post" action="/dashboard/checkout"><input type="hidden" name="csrf" value="${token_}"><input type="hidden" name="price" value="annual"><button class="primary">Continue payment</button></form>`,
    `<form method="post" action="/dashboard/check"><input type="hidden" name="csrf" value="${token_}"><button class="secondary">Check again</button></form>`,
  ])
    expect(wait).toContain(part);
  // The plan is not known.
  await plan("undecided", "unknown");
  const unknown = await page("/dashboard", cookie);
  expect(unknown).toContain("<h2>Your plan is not available now</h2>");
  expect(unknown).toContain("The payment provider did not answer for a day.");
  expect(unknown).not.toContain("Upgrade to Pro");
  // The payment provider does not answer. Nothing changes, and the page says so.
  await plan("undecided", "closed");
  const closed = await send("undecided", "/dashboard/checkout");
  expect(closed.headers.get("Location")).toBe(
    root + "/dashboard?note=provider",
  );
  expect(await page("/dashboard?note=provider", cookie)).toContain(
    "The payment provider does not answer now. Nothing changed. Try again in a few minutes.",
  );
  const shut = await send("undecided", "/dashboard/portal");
  expect(shut.headers.get("Location")).toBe(root + "/dashboard?note=unchanged");
  // A word that no action wrote gives no message.
  expect(await page("/dashboard?note=nothing", cookie)).not.toContain(
    'class="notice"',
  );
  // Pro that renews: the next charge, the customer portal, and a cancellation without a detour.
  await plan("member", "active", { end });
  const pro = await page("/dashboard", await browser("member"));
  const member = await token("member");
  expect(pro).toContain(
    "<h2>You have Pro</h2><p>Your plan renews on <b>December 24, 2027</b> for $59.00 a year.</p>",
  );
  expect(pro).toContain(
    `<form method="post" action="/dashboard/portal"><input type="hidden" name="csrf" value="${member}"><button class="secondary">Manage subscription</button></form>`,
  );
  expect(pro).toContain(
    `<details><summary class="danger act">Cancel</summary><div class="ask"><p>Cancel the next charge? Your plan runs until December 24, 2027. Kept links stay live and keep their passwords. From December 24, 2027, updates need an active plan. Export, delete and password changes stay free.</p><form method="post" action="/dashboard/cancel"><input type="hidden" name="csrf" value="${member}"><button class="danger">Cancel the plan</button></form></div></details>`,
  );
  expect(pro).not.toContain("Upgrade to Pro");
  expect(pro).not.toContain("Renew again");
  const portal = await send("member", "/dashboard/portal");
  expect(await onward(portal, "Continue to Polar")).toBe(
    "https://polar.test/portal/member",
  );
  const cancel = await send("member", "/dashboard/cancel");
  expect(cancel.headers.get("Location")).toBe(
    root + "/dashboard?note=cancelled",
  );
  expect(
    await page("/dashboard?note=cancelled", await browser("member")),
  ).toContain("Your plan does not renew anymore. Your kept Plops stay live.");
  const resume = await send("member", "/dashboard/resume");
  expect(resume.headers.get("Location")).toBe(root + "/dashboard?note=resumed");
  expect(
    await page("/dashboard?note=resumed", await browser("member")),
  ).toContain("Your plan renews again.");
  // An active plan refuses a second subscription.
  const twice = await send("member", "/dashboard/checkout", {
    price: "annual",
  });
  expect(twice.headers.get("Location")).toBe(root + "/dashboard");
  // Pro that does not renew: its end date, and the way back.
  await plan("lapsed", "active", { end, renew: false });
  const lapsed = await page("/dashboard", await browser("lapsed"));
  expect(lapsed).toContain(
    "<h2>You have Pro until December 24, 2027</h2><p>Your plan does not renew.",
  );
  expect(lapsed).toContain(
    `<form method="post" action="/dashboard/resume"><input type="hidden" name="csrf" value="${await token("lapsed")}"><button class="primary">Renew again</button></form>`,
  );
  expect(lapsed).toContain("Manage subscription");
  expect(lapsed).not.toContain('<summary class="danger act">Cancel</summary>');
  expect(lapsed).not.toContain("Upgrade to Pro");
});

test("a Plop that waits for its payment becomes permanent when the payment is confirmed, at the next look or after Check again", async () => {
  const cookie = await browser("hoping");
  const waiting = async (title: string) => {
    const made = await make(title, files);
    const opened = await api(
      { id: made.id, write_token: made.write_token },
      "/v1/claim",
    ).then(read);
    const started = await send("hoping", new URL(String(opened.url)).pathname, {
      price: "annual",
    });
    expect(await onward(started)).toBe(checkout("hoping"));
    expect(await row(made.id)).toMatchObject({
      owner: "hoping",
      permanent: 0,
      hold: expect.any(Number),
    });
    return made;
  };
  const first = await waiting("First");
  const second = await waiting("Second");
  // The payment is not confirmed. No look at the plan keeps a Plop.
  await plan("hoping", "pending");
  let html = await page("/dashboard", cookie);
  expect(html).not.toContain("Your Pro plan is active.");
  for (const made of [first, second])
    expect(partOf(html, slugOf(made))).toContain(
      "<span><b>Payment pending</b></span>",
    );
  const still = await send("hoping", "/dashboard/check");
  expect(still.headers.get("Location")).toBe(root + "/dashboard");
  expect((await row(first.id))!.permanent).toBe(0);
  // The payment is confirmed. The next look at the list keeps each Plop.
  await plan("hoping", "active");
  html = await page("/dashboard", cookie);
  expect(html).toContain(
    "Your Pro plan is active. Your Plops stay at their links.",
  );
  for (const made of [first, second]) {
    expect(partOf(html, slugOf(made))).toContain("<span>Permanent</span>");
    expect(partOf(html, slugOf(made))).toContain('class="danger act"');
    expect(await row(made.id)).toMatchObject({ permanent: 1, hold: null });
    expect((await get("/" + slugOf(made))).status).toBe(200);
  }
  // Check again does the same after a return from the payment provider.
  await plan("hoping", "free");
  const third = await waiting("Third");
  await plan("hoping", "active");
  const kept = await send("hoping", "/dashboard/check");
  expect(kept.headers.get("Location")).toBe(root + "/dashboard?note=kept");
  expect(await row(third.id)).toMatchObject({ permanent: 1, hold: null });
});

test("a payment makes each older Plop of the account permanent at the next look", async () => {
  const cookie = await browser("early");
  const mine = [
    await make("Older one", files, "early"),
    await make("Older two", files, "early"),
  ];
  const other = await make("Other", files, "neighbor");
  const removed = await make("Removed", files, "early");
  await env.DB.prepare("UPDATE plops SET expires=0 WHERE id=?")
    .bind(removed.id)
    .run();
  // Without a payment, a look changes nothing. The page says what Pro does.
  for (const state of ["free", "pending", "unknown"] as const) {
    await plan("early", state);
    const html = await page("/dashboard", cookie);
    expect(html).not.toContain("Your Pro plan is active.");
    if (state === "free")
      expect(html).toContain("Each Plop that you have now becomes permanent");
    for (const { id } of mine) expect((await row(id))!.permanent).toBe(0);
  }
  await plan("early", "active");
  const said = "Your Pro plan is active. Your Plops stay at their links.";
  const paid = await page("/dashboard", cookie);
  expect(paid).toContain(said);
  for (const made of mine) {
    expect(partOf(paid, slugOf(made))).toContain("<span>Permanent</span>");
    expect(await row(made.id)).toMatchObject({ permanent: 1, owner: "early" });
  }
  expect((await row(other.id))!.permanent).toBe(0);
  expect((await row(removed.id))!.permanent).toBe(0);
  // The next look has nothing to do. The end of the plan takes nothing away.
  expect(await page("/dashboard", cookie)).not.toContain(said);
  await plan("early", "free");
  await page("/dashboard", cookie);
  for (const { id } of mine) expect((await row(id))!.permanent).toBe(1);
});

test("the dashboard records its events under pseudonyms only", async () => {
  points = [];
  const mine = await make("Traced", files, "skipper");
  const at = "/dashboard/plops/" + mine.id;
  const skipper = await browser("skipper");
  const intruder = await browser("intruder");
  await trace("/dashboard", skipper);
  await trace(at, skipper);
  await trace(`${at}/keys`, skipper, await formOf("skipper"));
  const key = (
    JSON.parse((await row(mine.id))!.grants) as { id: string }[]
  )[0]!;
  await trace(
    `${at}/revoke`,
    skipper,
    await formOf("skipper", { key: key.id }),
  );
  await plan("skipper", "closed");
  await trace(
    "/dashboard/checkout",
    skipper,
    await formOf("skipper", { price: "annual" }),
  );
  await trace(at, intruder);
  await trace(`${at}/delete`, intruder, await formOf("intruder"));

  // Event, outcome, code, plan.
  const of = (p: Point) => p.blobs.slice(0, 4);
  expect(points.map(of)).toEqual([
    ["dashboard", "ok", "list", "free"],
    ["dashboard", "ok", "plop", ""],
    ["grant", "ok", "make", ""],
    ["grant", "ok", "revoke", ""],
    ["checkout", "no", "provider_unavailable", "free"],
    ["access", "no", "not_owner", ""],
    ["access", "no", "not_owner", ""],
  ]);
  // Each account and each Plop has one pseudonym in each event. They are keyed hashes.
  const [list, one, made, cut, pay, look, tried] = points;
  const account = list!.blobs[4]!;
  const plop = one!.blobs[5]!;
  const other = look!.blobs[4]!;
  for (const name of [account, plop, other])
    expect(name).toMatch(/^[0-9a-f]{32}$/);
  expect(new Set([account, plop, other]).size).toBe(3);
  expect(list!.blobs.slice(5)).toEqual(["", "web"]);
  expect(one!.blobs.slice(4)).toEqual([account, plop, "web"]);
  expect(made!.blobs.slice(4)).toEqual([account, plop, "web"]);
  expect(cut!.blobs.slice(4)).toEqual([account, plop, "web"]);
  expect(pay!.blobs.slice(4)).toEqual([account, "", "web"]);
  expect(look!.blobs.slice(4)).toEqual([other, "", "web"]);
  expect(tried!.blobs.slice(4)).toEqual([other, "", "web"]);
  for (const p of points) {
    // A random name of one request links its events, and a duration goes with each one.
    expect(p.indexes).toHaveLength(1);
    expect(p.indexes[0]).toMatch(/^[0-9a-f]{16}$/);
    expect(p.doubles).toEqual([expect.any(Number), -1]);
  }
  // No point holds an account, an identifier, a title or a file name.
  const all = JSON.stringify(points);
  for (const word of [
    "skipper",
    "intruder",
    "Traced",
    "index.html",
    mine.id,
    slugOf(mine),
  ])
    expect(all).not.toContain(word);
});
