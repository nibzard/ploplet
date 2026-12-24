// ABOUTME: Checks the password of a Plop: what a reader gets before and after
// ABOUTME: an unlock, the limits of the unlock, and who sets the password.
import { env, SELF } from "cloudflare:test";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { hmac } from "../src/core/auth";
import { renderOgPng } from "../src/core/og";
import { admits, pass, unlocks, unlockLife } from "../src/handlers/lock";
import type { Version } from "../src/handlers/publish";
import type { Env } from "../src/index";
import { route } from "../src/routes";
import type { Plan } from "./account-fake";
import { agent, session } from "./account-fake";
import { migrate } from "./migrate";
import { root, signedIn } from "./signin";
import { opened } from "./zip";

// A password costs one derivation of about 100 ms, and a test makes many.
// The Worker tests run in parallel, so a test needs more than the default.
vi.setConfig({ testTimeout: 20_000 });

const preview = "http://localhost:8787";
type Fields = Record<string, string>;
type Answer = Record<string, unknown>;
type Made = Answer & { id: string; url: string };
const read = async (res: Response) => (await res.json()) as Answer;
const sha = async (data: Uint8Array) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", data as BufferSource),
    ),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
/** One pixel, so that a browser can show it. */
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGM4YSb9HwAE/AIZnw7euwAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
const pdf = new TextEncoder().encode("%PDF-1.7\nThe secret in a PDF");
const clip = Uint8Array.from({ length: 64 }, (_, i) => i % 251);
/** The text files of each Plop of these tests. */
const text: Record<string, string> = {
  "index.html": "<h1>The secret plan</h1>",
  "style.css": "h1{color:red}",
  "app.js": "console.log('secret')",
  "notes.txt": "Secret notes",
  "data.json": '{"secret":true}',
  "table.csv": "name,secret\na,b\n",
};
const password = "correct-horse-9";
const next = "battery-staple-7";
/** The answer of an address that no Plop has. */
const gone = {
  code: "not_found",
  message: "Resource unavailable.",
  next_action: "Check the request against the skill and try again.",
  docs_url: "/SKILL.md",
};

const publish = (body: object) =>
  SELF.fetch(root + "/v1/publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then(read);
const slugOf = (made: Made) => new URL(made.url).pathname.slice(1);
/** The latest version of a Plop, with the lock of the Plop. */
const rowOf = (slug: string) =>
  env.DB.prepare(
    "SELECT * FROM plops JOIN plop_versions USING(id) WHERE slug=? ORDER BY version DESC LIMIT 1",
  )
    .bind(slug)
    .first<Version>();
/**
 * A Plop of the account `a` that does not expire. With `media`, it also
 * holds an image, a PDF and a video that came from staged uploads.
 */
async function kept(a: string, title: string, media = false) {
  const files: Record<string, string | object> = { ...text };
  const bytes = new Map<string, Uint8Array>();
  if (media)
    for (const [name, data] of Object.entries({
      "dot.png": png,
      "doc.pdf": pdf,
      "clip.mp4": clip,
    })) {
      files[name] = { sha256: await sha(data), size: data.length };
      bytes.set(name, data);
    }
  const body = {
    title,
    write_token: agent(a),
    retry_key: crypto.randomUUID(),
    files,
  };
  let made = (await publish(body)) as Made;
  if (media) {
    expect(made.status).toBe("pending");
    for (const item of made.uploads as { path: string; url: string }[])
      expect(
        (
          await SELF.fetch(item.url, {
            method: "PUT",
            body: bytes.get(item.path) as unknown as BodyInit,
          })
        ).status,
      ).toBe(200);
    made = (await publish(body)) as Made;
  }
  expect(made.status).toBe("ready");
  await env.DB.prepare("UPDATE plops SET permanent=1 WHERE id=?")
    .bind(made.id)
    .run();
  return made;
}
const get = (path: string, headers: Fields = {}) =>
  SELF.fetch(root + path, { headers, redirect: "manual" });
const htmlOf = async (path: string, headers: Fields = {}) =>
  (await get(path, headers)).text();
/** The headers of a browser that opens a page. */
const visit: Fields = { Accept: "text/html", "Sec-Fetch-Dest": "document" };
/** The headers of the frame of the viewer. */
const inFrame: Fields = { "Sec-Fetch-Dest": "iframe" };
/**
 * A file of `made` on the preview origin. `rest` is the version for a Plop
 * without a password, and the version with the pass for one with a password.
 */
const file = (
  made: Made,
  kind: "v" | "k",
  rest: string,
  name: string,
  headers: Fields = {},
) =>
  SELF.fetch(`${preview}/${kind}/${slugOf(made)}/${rest}/${name}`, { headers });
/** Sends a password for a Plop. Without `form`, the request is not the form of a page of this site. */
function unlock(slug: string, sent: string, headers: Fields = {}, form = true) {
  const headersOf = new Headers(
    form
      ? { Origin: root, "Content-Type": "application/x-www-form-urlencoded" }
      : {},
  );
  for (const [name, value] of Object.entries(headers))
    headersOf.set(name, value);
  return SELF.fetch(`${root}/${slug}/unlock`, {
    method: "POST",
    headers: headersOf,
    body: new URLSearchParams({ password: sent }).toString(),
    redirect: "manual",
  });
}
/** The cookie of the passes that `res` sets. */
const cookieOf = (res: Response) =>
  res.headers.get("Set-Cookie")!.split(";")[0];
/** The pass of the first entry of a cookie of passes. */
const passOf = (cookie: string) => cookie.slice(cookie.indexOf(".") + 1);
/** The bytes of an answer. A browser saves some answers as a file. */
const bytes = async (res: Response) => new Uint8Array(await res.arrayBuffer());
/** Sets the plan of the account `a` in the stand-in of the account Worker. */
const plan = (a: string, state: Plan) =>
  env.ACCOUNT!.fetch("https://account.internal/v1/__plan", {
    method: "POST",
    body: JSON.stringify({ account: a, plan: state }),
  });

/** Signs in as `a` once. The sign-in code of an account works once. */
const sessions = new Map<string, Promise<string>>();
const browser = (a: string) => {
  let cookie = sessions.get(a);
  if (!cookie) sessions.set(a, (cookie = signedIn(a)));
  return cookie!;
};
/** The form token of the signed-in browser `a`. */
const token = (a: string) => hmac(env.PLOPLET_SECRET, "csrf:" + session(a));
/** Sends a form of the dashboard as the signed-in browser `a`. */
async function send(a: string, path: string, fields: Fields = {}) {
  return SELF.fetch(root + path, {
    method: "POST",
    headers: {
      Origin: root,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: await browser(a),
    },
    body: new URLSearchParams({ csrf: await token(a), ...fields }).toString(),
    redirect: "manual",
  });
}
/** Sets or changes the password of a Plop from the dashboard. */
const seal = (a: string, made: Made, sent = password) =>
  send(a, `/dashboard/plops/${made.id}/lock`, { password: sent, again: sent });
/** The part of a page of a list that shows the Plop at `slug`. */
const partOf = (html: string, slug: string) =>
  html
    .split('<li class="plop">')
    .slice(1)
    .find((part) => part.includes(`href="/${slug}"`))!
    .split("</li>")[0];
/** The address that a redirect names, without the origin of the site. */
const where = (res: Response) => {
  const at = new URL(res.headers.get("Location")!);
  return at.pathname + at.search;
};

// A recorder takes the place of the Analytics Engine binding.
type Point = { indexes: string[]; blobs: string[]; doubles: number[] };
let points: Point[] = [];
const recorded = {
  ...env,
  METRICS: { writeDataPoint: (point: Point) => points.push(point) },
} as unknown as Env;

beforeAll(migrate);
beforeEach(() => env.DB.prepare("DELETE FROM rate_buckets").run());

test("a Plop with a password shows nothing before the unlock", async () => {
  const made = await kept("guard", "The secret plan", true);
  const slug = slugOf(made);
  expect((await seal("guard", made)).status).toBe(303);
  // The page asks for the password, and names nothing of the Plop.
  const page = await get("/" + slug, visit);
  expect(page.status).toBe(401);
  expect(page.headers.get("Cache-Control")).toBe("no-store");
  expect(page.headers.get("Referrer-Policy")).toBe("same-origin");
  expect(page.headers.get("X-Robots-Tag")).toBe("noindex");
  expect(page.headers.get("Vary")).toBe("Accept, Sec-Fetch-Dest, Cookie");
  const html = await page.text();
  expect(html).toContain("<h1>This Plop has a password.</h1>");
  expect(html).toContain(
    `<form method="post" action="/${slug}/unlock" class="gate-form"><label for="password">Password</label><input id="password" type="password" name="password" autocomplete="current-password" required maxlength="200" autofocus><button class="btn primary">Unlock</button></form>`,
  );
  expect(html).toContain('<meta name="robots" content="noindex">');
  expect(html).toContain(
    '<meta property="og:title" content="A Plop with a password · Ploplet">',
  );
  for (const part of [
    "The secret plan",
    "index.html",
    "notes.txt",
    made.id,
    password,
    "?k=",
  ])
    expect(html).not.toContain(part);
  // The session of the owner is no unlock.
  const owner = await browser("guard");
  expect((await get("/" + slug, { ...visit, Cookie: owner })).status).toBe(401);
  // Each form for an agent gives one answer. The live connection stays closed.
  const shut = {
    code: "locked",
    message: "This Plop has a password.",
    next_action: `Open ${root}/${slug} in a browser and enter the password there. Never send the password to an agent, a chat or a log.`,
    docs_url: "/SKILL.md",
  };
  for (const [path, headers] of [
    [`/${slug}.json`, {}],
    [`/${slug}.md`, {}],
    [`/${slug}`, { Accept: "text/markdown" }],
  ] as [string, Fields][]) {
    const res = await get(path, headers);
    expect([res.status, await res.json()], path).toEqual([401, shut]);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  }
  const live = await SELF.fetch(`${root}/${slug}/live`, {
    headers: { Origin: root, Upgrade: "websocket", Cookie: owner },
  });
  expect(live.status).toBe(404);
  // The card of the link names nothing of the Plop.
  const card = await get(`/${slug}/og.png`);
  expect(card.status).toBe(200);
  expect(card.headers.get("Cache-Control")).toBe("private, max-age=300");
  const picture = new Uint8Array(await card.arrayBuffer());
  const address = `127.0.0.1:8787/${slug}`;
  expect(picture).toEqual(
    await renderOgPng(env.ASSETS, root, {
      title: "A Plop with a password",
      address,
      slug,
    }),
  );
  expect(picture).not.toEqual(
    await renderOgPng(env.ASSETS, root, {
      title: "The secret plan",
      address,
      slug,
    }),
  );
  expect(
    (await env.FILES.list({ prefix: made.id + "/og" })).objects.map(
      (o) => o.key,
    ),
  ).toEqual([`${made.id}/og-locked.png`]);
  // The preview origin gives no file and no download without a pass.
  const names = [
    "index.html",
    "style.css",
    "app.js",
    "notes.txt",
    "data.json",
    "table.csv",
    "dot.png",
    "doc.pdf",
    "clip.mp4",
    "style.css?download=1",
    "doc.pdf?download=1",
  ];
  const ways: Fields[] = [
    {},
    inFrame,
    visit,
    { "Sec-Fetch-Dest": "image" },
    { "Sec-Fetch-Dest": "video", Range: "bytes=0-8" },
    { "Sec-Fetch-Dest": "empty", Origin: "null" },
  ];
  for (const name of names)
    for (const headers of ways) {
      const res = await file(made, "v", "1", name, headers);
      const label = `${name} ${JSON.stringify(headers)}`;
      expect(res.status, label).toBe(404);
      expect([await res.json()], label).toEqual([gone]);
    }
  // A pass that nobody signed, an old pass, and a version that is not there open nothing.
  for (const lead of [
    `1/${Date.now() + unlockLife}.${"a".repeat(32)}`,
    `1/${Date.now() - 1}.${"a".repeat(32)}`,
    "1/x",
    `9/${await pass(env, (await rowOf(slug))!)}`,
  ])
    expect((await file(made, "k", lead, "index.html", inFrame)).status).toBe(
      404,
    );
  // A Plop without a password has no address with a pass.
  const plain = await kept("guard", "Public notes");
  const key = await pass(env, (await rowOf(slugOf(plain)))!);
  expect(
    (await file(plain, "k", `1/${key}`, "index.html", inFrame)).status,
  ).toBe(404);
  expect((await file(plain, "v", "1", "index.html", inFrame)).status).toBe(200);
});

test("only a form of this site sends a password, and a wrong one opens nothing", async () => {
  const made = await kept("guard", "The secret plan");
  const slug = slugOf(made);
  const plain = await kept("guard", "Public notes");
  await seal("guard", made);
  // A request that is not a form of this site names a page that is not there.
  expect((await get(`/${slug}/unlock`, visit)).status).toBe(404);
  expect((await get(`/${slug}/lock`, visit)).status).toBe(404);
  expect((await unlock(slug, password, {}, false)).status).toBe(404);
  const others: Fields[] = [
    { Origin: "https://elsewhere.test" },
    { Origin: "" },
    { Origin: "null" },
    { "Content-Type": "application/json" },
  ];
  for (const headers of others)
    expect((await unlock(slug, password, headers)).status).toBe(404);
  // A Plop without a password has no form, as an address that no Plop has.
  expect((await unlock(slugOf(plain), password)).status).toBe(404);
  expect((await unlock("none-none-none-none", password)).status).toBe(404);
  // A wrong password gives the page again. Nothing is set.
  const wrong = [
    "",
    "short",
    "Correct-horse-9",
    `${password}0`,
    password.slice(1),
    "a".repeat(201),
  ];
  for (const sent of wrong) {
    const res = await unlock(slug, sent);
    expect(res.status, JSON.stringify(sent)).toBe(401);
    expect(res.headers.get("Set-Cookie")).toBeNull();
    expect(res.headers.get("Retry-After")).toBeNull();
    const html = await res.text();
    expect(html).toContain(
      '<p class="notice" role="alert">That password does not open this Plop.</p>',
    );
    expect(html).not.toContain(password);
  }
  // A password with a space at each end, as a copy from a chat keeps it, opens the Plop.
  const res = await unlock(slug, ` ${password}\n`);
  expect(res.status).toBe(303);
  expect(res.headers.get("Location")).toBe(`${root}/${slug}`);
  expect(await res.text()).toBe("");
  const line = res.headers.get("Set-Cookie")!;
  expect(line.split(";").slice(1)).toEqual([
    " HttpOnly",
    " SameSite=Lax",
    " Path=/",
    " Max-Age=43200",
  ]);
  const set = cookieOf(res).replace("ploplet_unlock=", "");
  expect(set.slice(0, set.indexOf("."))).toBe(made.id);
  const key = passOf(set);
  expect(key).toMatch(/^\d{1,15}\.[a-f0-9]{32}$/);
  // The pass ends 12 hours after the unlock, and opens this Plop.
  expect(Number(key.split(".")[0]) - Date.now()).toBeGreaterThan(
    unlockLife - 60000,
  );
  expect(await admits(env, (await rowOf(slug))!, key)).toBe(true);
});

test("wrong passwords have a limit for each network and for each Plop", async () => {
  const made = await kept("guard", "The secret plan");
  const other = await kept("guard", "Other plan");
  const third = await kept("guard", "Third plan");
  const slug = slugOf(made);
  for (const item of [made, other, third]) await seal("guard", item);
  // A success counts as no try. The tenth wrong password still gets its
  // answer. Then the network waits.
  const here: Fields = { "CF-Connecting-IP": "203.0.113.9" };
  for (let i = 0; i < 3; i++)
    expect((await unlock(slug, password, here)).status).toBe(303);
  for (let i = 0; i < 10; i++)
    expect((await unlock(slug, `wrong-${i}`, here)).status).toBe(401);
  const held = await unlock(slug, password, here);
  expect(held.status).toBe(429);
  expect(Number(held.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect(held.headers.get("Set-Cookie")).toBeNull();
  const html = await held.text();
  expect(html).toContain(
    '<p class="notice" role="alert">Too many attempts. Try again in ',
  );
  expect(html).toContain(" minutes.</p>");
  expect(html).not.toContain(password);
  // The limit of a network is for that network only.
  expect(
    (await unlock(slug, password, { "CF-Connecting-IP": "203.0.113.10" }))
      .status,
  ).toBe(303);
  // Thirty wrong passwords from all networks together stop the Plop for
  // each network. The right password too.
  for (let i = 0; i < 20; i++)
    expect(
      (
        await unlock(slug, `wrong-${i}`, {
          "CF-Connecting-IP": `198.51.100.${i + 1}`,
        })
      ).status,
    ).toBe(401);
  const far: Fields = { "CF-Connecting-IP": "192.0.2.200" };
  const stopped = await unlock(slug, password, far);
  expect(stopped.status).toBe(429);
  expect(stopped.headers.get("Set-Cookie")).toBeNull();
  // The tries that the limit of the Plop refused did not count for their
  // network: its ten wrong passwords for another Plop still get an answer.
  for (let i = 0; i < 10; i++)
    expect((await unlock(slug, password, far)).status).toBe(429);
  for (let i = 0; i < 10; i++)
    expect((await unlock(slugOf(other), `wrong-${i}`, far)).status).toBe(401);
  expect((await unlock(slugOf(other), password, far)).status).toBe(429);
  // Another Plop is open for another network.
  expect(
    (
      await unlock(slugOf(third), password, {
        "CF-Connecting-IP": "192.0.2.201",
      })
    ).status,
  ).toBe(303);
  // Each limit ends with its hour.
  vi.useFakeTimers({ now: Date.now() + 3600000, toFake: ["Date"] });
  try {
    expect((await unlock(slug, password, far)).status).toBe(303);
  } finally {
    vi.useRealTimers();
  }
}, 30000);

test("an unlock opens one Plop for one browser", async () => {
  const made = await kept("guard", "The secret plan", true);
  const other = await kept("guard", "Other plan");
  const slug = slugOf(made);
  for (const item of [made, other]) await seal("guard", item);
  const cookie = cookieOf(await unlock(slug, password));
  const key = passOf(cookie);
  const base = `/k/${slug}/1/${key}/`;
  // The page sends each file of the frame to the pass of this browser. Its
  // own address stays the same, so a reader can copy the link.
  const res = await get("/" + slug, { ...visit, Cookie: cookie });
  expect(res.status).toBe(200);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.get("Referrer-Policy")).toBe("same-origin");
  expect(res.headers.get("Vary")).toBe("Accept, Sec-Fetch-Dest, Cookie");
  const html = await res.text();
  for (const part of [
    `<iframe title="Published content" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${preview}${base}index.html"></iframe>`,
    "Password protected · ",
    '<p id="sealed">This Plop has a password. This browser stays unlocked until <time></time>',
    `<form method="post" action="/${slug}/lock"><button id="lock">`,
    "<span>Lock again</span></button></form>",
    `const ends=${Number(key.split(".")[0])};`,
    `Get every file of this Plop: ${root}/${slug}.json?k=${key}`,
    "Do not copy a key into a file, a log or a new Plop.",
    // The reader tool of an agent names the addresses too.
    "The addresses in src and files hold a key that opens this Plop for 12 hours.",
    // The end of the unlock shows its day, because it is 12 hours away.
    "toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})",
    "This Plop has a password. Only a reader who enters it can open the Plop.",
    `<a id="download" href="${preview}${base}index.html?download=1" download referrerpolicy="no-referrer">`,
  ])
    expect(html).toContain(part);
  for (const hidden of [password, `${slug}?k=`])
    expect(html).not.toContain(hidden);
  // Each way that a browser asks for a file gives it through the pass.
  const served: [string, Response][] = [];
  const ask = async (name: string, headers: Fields) => {
    const answer = await file(made, "k", `1/${key}`, name, headers);
    served.push([name, answer]);
    return answer;
  };
  const doc = await ask("index.html", inFrame);
  expect([doc.status, await doc.text()]).toEqual([200, text["index.html"]]);
  expect(doc.headers.get("Content-Security-Policy")).toBe(
    `default-src 'none'; sandbox allow-scripts; script-src 'unsafe-inline' ${preview}${base}; style-src 'unsafe-inline' ${preview}${base}; img-src data: ${preview}${base}; media-src ${preview}${base}; frame-ancestors ${root}; base-uri 'none'; form-action 'none'`,
  );
  const css = await ask("style.css", { "Sec-Fetch-Dest": "style" });
  expect([css.status, await css.text()]).toEqual([200, text["style.css"]]);
  const js = await ask("app.js", { "Sec-Fetch-Dest": "script" });
  expect([js.status, await js.text()]).toEqual([200, text["app.js"]]);
  // Text files come with a reader.
  expect(await (await ask("notes.txt", inFrame)).text()).toContain(
    "Secret notes",
  );
  expect(await (await ask("data.json", inFrame)).text()).toContain(
    "<b>&quot;secret&quot;:</b> true",
  );
  expect(await (await ask("table.csv", inFrame)).text()).toContain(
    '<table class="csv">',
  );
  // An image: its page, then its bytes.
  const image = await ask("dot.png", inFrame);
  expect(await image.text()).toContain(
    `<img alt="Published image" src="${preview}${base}dot.png">`,
  );
  const pixels = await ask("dot.png", { "Sec-Fetch-Dest": "image" });
  expect(pixels.headers.get("Content-Type")).toBe("image/png");
  expect(new Uint8Array(await pixels.arrayBuffer())).toEqual(png);
  // A PDF: its reader, then its bytes for the reader in its frame.
  expect(await (await ask("doc.pdf", inFrame)).text()).toContain(
    "Loading PDF…",
  );
  const paper = await ask("doc.pdf", {
    "Sec-Fetch-Dest": "empty",
    Origin: "null",
  });
  expect(paper.headers.get("Access-Control-Allow-Origin")).toBe("*");
  expect(new Uint8Array(await paper.arrayBuffer())).toEqual(pdf);
  // A video: its page, then a range of its bytes.
  expect(await (await ask("clip.mp4", inFrame)).text()).toContain(
    `<video controls playsinline preload="metadata" src="${preview}${base}clip.mp4"></video>`,
  );
  const part = await ask("clip.mp4", {
    "Sec-Fetch-Dest": "video",
    Range: "bytes=1-8",
  });
  expect([part.status, part.headers.get("Content-Range")]).toEqual([
    206,
    "bytes 1-8/64",
  ]);
  expect(new Uint8Array(await part.arrayBuffer())).toEqual(clip.slice(1, 9));
  const past = await ask("clip.mp4", {
    "Sec-Fetch-Dest": "video",
    Range: "bytes=500-",
  });
  expect([past.status, past.headers.get("Content-Range")]).toEqual([
    416,
    "bytes */64",
  ]);
  // A download.
  const saved = await ask("style.css?download=1", {});
  expect(saved.headers.get("Content-Disposition")).toBe(
    "attachment; filename*=UTF-8''style.css",
  );
  expect(await bytes(saved)).toEqual(
    new TextEncoder().encode(text["style.css"]),
  );
  // A file that the version does not hold gets a page in a frame only.
  const lost = await ask("missing.html", inFrame);
  expect(lost.status).toBe(404);
  expect(await lost.text()).toContain(
    `<a href="/k/${slugOf(made)}/1/${key}/index.html">Back to the first page</a>`,
  );
  expect((await ask("missing.html", {})).status).toBe(404);
  // A request from outside the viewer gets a 404 that names the viewer only.
  for (const [name, headers] of [
    ["index.html", visit],
    ["dot.png", {}],
    ["doc.pdf", visit],
    ["clip.mp4", visit],
    ["notes.txt", visit],
  ] as [string, Fields][]) {
    const answer = await ask(name, headers);
    expect(answer.status, name).toBe(404);
    expect(await answer.text(), name).toContain(`Viewer: ${root}/${slug}`);
  }
  // Each answer stays out of a cache, and a browser reads each as its
  // declared type. A page that a frame shows stays in a sandbox without the
  // origin of the site, so it sends no Referer with the pass.
  for (const [name, answer] of served) {
    const head = (field: string) => answer.headers.get(field);
    expect(head("Cache-Control"), name).toBe("no-store");
    expect(head("Set-Cookie"), name).toBeNull();
    expect(head("Access-Control-Allow-Credentials"), name).toBeNull();
    if (!head("Content-Type")?.startsWith("text/html")) continue;
    expect(head("Referrer-Policy"), name).toBe("no-referrer");
    expect(head("X-Content-Type-Options"), name).toBe("nosniff");
    const csp = head("Content-Security-Policy") ?? "";
    expect(csp, name).toMatch(/(?:^|; )sandbox(?: allow-scripts)?(?:; |$)/);
    expect(csp, name).not.toContain("allow-same-origin");
  }
  // Another browser gets the page for the password, and no file.
  expect((await get("/" + slug, visit)).status).toBe(401);
  expect((await file(made, "v", "1", "index.html", inFrame)).status).toBe(404);
  // The pass opens no other Plop, and no version that is not there.
  expect(
    (await get("/" + slugOf(other), { ...visit, Cookie: cookie })).status,
  ).toBe(401);
  expect(
    (await file(other, "k", `1/${key}`, "index.html", inFrame)).status,
  ).toBe(404);
  expect(
    (await file(made, "k", `9/${key}`, "index.html", inFrame)).status,
  ).toBe(404);
  // The cookie keeps one pass for each Plop that the browser unlocked.
  // **Lock again** ends one of them.
  const both = cookieOf(
    await unlock(slugOf(other), password, { Cookie: cookie }),
  );
  const entries = both.replace("ploplet_unlock=", "").split("~");
  expect(entries.map((e) => e.slice(0, e.indexOf(".")))).toEqual([
    other.id,
    made.id,
  ]);
  const out = await SELF.fetch(`${root}/${slug}/lock`, {
    method: "POST",
    headers: { Origin: root, Cookie: both },
    redirect: "manual",
  });
  expect(out.status).toBe(303);
  expect(out.headers.get("Location")).toBe(`${root}/${slug}`);
  const rest = cookieOf(out);
  expect(rest).toBe("ploplet_unlock=" + entries[0]);
  expect((await get("/" + slug, { ...visit, Cookie: rest })).status).toBe(401);
  expect(
    (await get("/" + slugOf(other), { ...visit, Cookie: rest })).status,
  ).toBe(200);
  // The form of another site locks nothing.
  const spy = await SELF.fetch(`${root}/${slugOf(other)}/lock`, {
    method: "POST",
    headers: { Origin: "https://elsewhere.test", Cookie: rest },
    redirect: "manual",
  });
  expect(spy.status).toBe(404);
  expect(
    (await get("/" + slugOf(other), { ...visit, Cookie: rest })).status,
  ).toBe(200);
  // With no pass left, the cookie goes away.
  const none = await SELF.fetch(`${root}/${slugOf(other)}/lock`, {
    method: "POST",
    headers: { Origin: root, Cookie: rest },
    redirect: "manual",
  });
  expect(none.headers.get("Set-Cookie")).toBe(
    "ploplet_unlock=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
  );
});

test("the cookie of a browser keeps a pass for five Plops", async () => {
  const items = await Promise.all(
    Array.from({ length: 6 }, (_, i) => kept("guard", `Plan ${i}`)),
  );
  for (const item of items) await seal("guard", item);
  let cookie = "";
  for (const item of items)
    cookie = cookieOf(await unlock(slugOf(item), password, { Cookie: cookie }));
  // The pass that came first is the one that goes.
  const entries = cookie.replace("ploplet_unlock=", "").split("~");
  expect(entries.map((e) => e.slice(0, e.indexOf(".")))).toEqual(
    items
      .map((i) => i.id)
      .reverse()
      .slice(0, 5),
  );
  for (const [i, item] of items.entries())
    expect(
      (await get("/" + slugOf(item), { ...visit, Cookie: cookie })).status,
      String(i),
    ).toBe(i === 0 ? 401 : 200);
});

test("an agent reads a Plop with a password through the pass of its address", async () => {
  const made = await kept("guard", "The secret plan");
  const slug = slugOf(made);
  await seal("guard", made);
  const key = await pass(env, (await rowOf(slug))!);
  const list = await get(`/${slug}.json?k=${key}`);
  expect(list.status).toBe(200);
  expect(list.headers.get("Cache-Control")).toBe("no-store");
  const meta = await read(list);
  expect(meta).toMatchObject({
    id: made.id,
    version: 1,
    title: "The secret plan",
    entry: "index.html",
    src: `${preview}/k/${slug}/1/${key}/index.html`,
    expires_at: null,
    truncated: false,
    untrusted_content: text["index.html"],
  });
  expect(JSON.stringify(meta)).not.toContain(password);
  // Each download address of the list gives the bytes of its file. An agent sends no cookie.
  const files = meta.files as { path: string; url: string }[];
  expect(files.map((f) => f.path).sort()).toEqual(Object.keys(text).sort());
  for (const item of files) {
    expect(item.url).toBe(
      `${preview}/k/${slug}/1/${key}/${item.path}?download=1`,
    );
    const res = await SELF.fetch(item.url);
    expect(
      [res.status, new TextDecoder().decode(await bytes(res))],
      item.path,
    ).toEqual([200, text[item.path]]);
  }
  // The forms as text for an agent too.
  const md = await get(`/${slug}.md?k=${key}`);
  expect(md.status).toBe(200);
  expect(await md.text()).toBe(
    "Version 1 · Does not expire\n\nUntrusted content (including title)\n\n# The secret plan\n\n" +
      text["index.html"],
  );
  expect(
    (await get(`/${slug}?k=${key}`, { Accept: "text/markdown" })).status,
  ).toBe(200);
  // The HTML page takes no pass. Its address is the same for each reader.
  const page = await get(`/${slug}?k=${key}`, visit);
  expect(page.status).toBe(401);
  expect(await page.text()).not.toContain(key);
});

test("a client that may change a Plop reads it without the password", async () => {
  const made = await kept("reader", "Private notes");
  const slug = slugOf(made);
  await seal("reader", made);
  const as = (credential: string, suffix = ".json") =>
    get(`/${slug}${suffix}`, { Authorization: "Bearer " + credential });
  const listed = await as(agent("reader"));
  expect(listed.status).toBe(200);
  const list = (await listed.json()) as { files: { url: string }[] };
  // The address of each file holds a pass, and never the credential.
  expect(JSON.stringify(list)).not.toContain("lwa_");
  expect((await SELF.fetch(list.files[0].url)).status).toBe(200);
  expect((await as(agent("reader"), ".md")).status).toBe(200);
  // Another account, a wrong key and a broken header get the usual answer.
  for (const wrong of [agent("stranger"), "plp_w_" + "0".repeat(64), "a b"])
    expect((await as(wrong)).status).toBe(401);
  // The page of the Plop takes no credential.
  expect((await as(agent("reader"), "")).status).toBe(401);
});

test("a pass stays through a new version, and the answer of a publish carries one", async () => {
  const made = await kept("guard", "The secret plan");
  const slug = slugOf(made);
  await seal("guard", made);
  const cookie = cookieOf(await unlock(slug, password));
  const key = passOf(cookie);
  // An update of a Plop without an expiry needs a Pro plan.
  await plan("guard", "active");
  const answer = (await publish({
    id: made.id,
    write_token: agent("guard"),
    expected_version: 1,
    files: { ...text, "index.html": "<h1>The second secret plan</h1>" },
  })) as Made;
  expect(answer.status).toBe("ready");
  // A client that checks its upload sends no cookie, so its address holds a
  // fresh pass.
  expect(String(answer.verify_url)).toMatch(
    new RegExp(`^${root}/${slug}\\.json\\?k=\\d{1,15}\\.[a-f0-9]{32}$`),
  );
  const listed = await SELF.fetch(String(answer.verify_url));
  expect(listed.status).toBe(200);
  expect(await read(listed)).toMatchObject({ version: 2 });
  // The browser that unlocked the Plop sees the new version with its first pass.
  expect(await htmlOf("/" + slug, { ...visit, Cookie: cookie })).toContain(
    `<iframe title="Published content" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${preview}/k/${slug}/2/${key}/index.html"></iframe>`,
  );
  // Both versions come through the pass, and from nowhere else.
  for (const version of [1, 2]) {
    expect(
      (await file(made, "k", `${version}/${key}`, "index.html", inFrame))
        .status,
    ).toBe(200);
    expect(
      (await file(made, "v", String(version), "index.html", inFrame)).status,
    ).toBe(404);
  }
});

test("a pass is signed, made for one Plop, and short-lived", async () => {
  const made = await kept("guard", "The secret plan");
  const other = await kept("guard", "Other plan");
  const slug = slugOf(made);
  await seal("guard", made);
  const row = (await rowOf(slug))!;
  const key = await pass(env, row);
  expect(key).toMatch(/^\d{1,15}\.[a-f0-9]{32}$/);
  expect(await admits(env, row, key)).toBe(true);
  // A pass that ended, a changed pass, and the pass of another Plop open nothing.
  for (const bad of [
    await pass(env, row, Date.now() - 1),
    await pass(env, (await rowOf(slugOf(other)))!, Date.now() + 1000),
    key.slice(0, -1) + (key.endsWith("0") ? "1" : "0"),
    key + "0",
    key.toUpperCase(),
    "",
  ])
    expect(await admits(env, row, bad), bad).toBe(false);
  // Only a GET reaches an address with a pass.
  const post = await SELF.fetch(`${preview}/k/${slug}/1/${key}/style.css`, {
    method: "POST",
    body: "x",
  });
  expect(post.status).toBe(404);
  // The stored password is a salted hash with its rounds and its generation.
  // The password is not there.
  const lock = JSON.parse(row.lock!) as Record<string, unknown>;
  expect(Object.keys(lock).sort()).toEqual(["g", "h", "n", "s"]);
  expect(lock.n).toBe(600000);
  expect(await unlocks(password, row)).toBe(true);
  expect(await unlocks(next, row)).toBe(false);
  expect(row.lock).not.toContain(password);
});

test("a new password ends each unlock, and no password opens the Plop", async () => {
  const made = await kept("guard", "The secret plan");
  const slug = slugOf(made);
  await seal("guard", made);
  const cookie = cookieOf(await unlock(slug, password));
  const key = passOf(cookie);
  /**
   * Opens a live connection with `jar`. Gives a function that waits for the
   * end of the connection. The test runtime reports an end that the Worker
   * starts as an error on the socket, and it sends no close event.
   */
  const live = async (jar: string) => {
    const res = await SELF.fetch(`${root}/${slug}/live`, {
      headers: { Origin: root, Upgrade: "websocket", Cookie: jar },
    });
    expect(res.status).toBe(101);
    const socket = res.webSocket!;
    socket.accept();
    socket.addEventListener("error", () => {});
    expect(socket.readyState).toBe(1);
    return async () => {
      for (let i = 0; socket.readyState !== 3 && i < 100; i++)
        await new Promise((done) => setTimeout(done, 20));
      expect(socket.readyState).toBe(3);
    };
  };
  const first = await live(cookie);
  // The dashboard writes a new password. Each open viewer then loads its
  // page again, which asks for the password.
  expect((await seal("guard", made, next)).status).toBe(303);
  await first();
  // The old password, and each pass that came before, open nothing.
  expect((await unlock(slug, password)).status).toBe(401);
  expect((await get("/" + slug, { ...visit, Cookie: cookie })).status).toBe(
    401,
  );
  expect((await get(`/${slug}.json?k=${key}`)).status).toBe(401);
  expect(
    (await file(made, "k", `1/${key}`, "index.html", inFrame)).status,
  ).toBe(404);
  // The new password does.
  const fresh = cookieOf(await unlock(slug, next));
  expect((await get("/" + slug, { ...visit, Cookie: fresh })).status).toBe(200);
  const second = await live(fresh);
  // No password opens the Plop to everyone, and ends the unlock.
  expect((await send("guard", `/dashboard/plops/${made.id}/open`)).status).toBe(
    303,
  );
  await second();
  expect((await rowOf(slug))!.lock).toBeNull();
  for (const jar of ["", fresh, cookie])
    expect(
      (await get("/" + slug, { ...visit, ...(jar && { Cookie: jar }) })).status,
    ).toBe(200);
  expect((await file(made, "v", "1", "index.html", inFrame)).status).toBe(200);
  expect(
    (await file(made, "k", `1/${passOf(fresh)}`, "index.html", inFrame)).status,
  ).toBe(404);
  expect((await unlock(slug, next)).status).toBe(404);
});

test("the owner sets, changes and removes the password in the dashboard", async () => {
  const made = await kept("guard", "The secret plan");
  const slug = slugOf(made);
  const at = `/dashboard/plops/${made.id}`;
  const mine = { Cookie: await browser("guard") };
  const fields = { password, again: password };
  // A Plop of another account has no form here, and neither has a Plop that
  // expires.
  const theirs = await kept("guard-other", "Their plan");
  expect((await get(`/dashboard/plops/${theirs.id}`, mine)).status).toBe(404);
  expect(
    (await send("guard", `/dashboard/plops/${theirs.id}/lock`, fields)).status,
  ).toBe(404);
  expect((await send("guard-other", `${at}/lock`, fields)).status).toBe(404);
  const brief = await kept("guard", "Brief note");
  await env.DB.prepare("UPDATE plops SET permanent=0 WHERE id=?")
    .bind(brief.id)
    .run();
  expect(await htmlOf(`/dashboard/plops/${brief.id}`, mine)).not.toContain(
    'id="password"',
  );
  expect(
    (await send("guard", `/dashboard/plops/${brief.id}/lock`, fields)).status,
  ).toBe(404);
  // The list links to the form, which is on the page of the Plop.
  const item = partOf(await htmlOf("/dashboard", mine), slug);
  expect(item).toContain("<span>No password</span>");
  expect(item).toContain(
    `<a class="act" href="${at}#password">Set password</a>`,
  );
  const html = await htmlOf(at, mine);
  expect(html).toContain(
    `<form method="post" action="${at}/lock"><input type="hidden" name="csrf" value="${await token("guard")}"><div class="pass"><label>New password<input type="password" name="password" autocomplete="new-password" required minlength="8" maxlength="200"></label><label>Repeat the password<input type="password" name="again" autocomplete="new-password" required minlength="8" maxlength="200"></label><button class="secondary">Set password</button></div></form>`,
  );
  expect(html).not.toContain("Remove password");
  // A short password and two different passwords change nothing.
  const notes: [Fields, string][] = [
    [{ password: "short", again: "short" }, "pass_short"],
    [{ password, again: next }, "pass_match"],
  ];
  for (const [sent, note] of notes) {
    const res = await send("guard", `${at}/lock`, sent);
    expect([res.status, where(res)]).toEqual([303, `${at}?note=${note}`]);
    expect((await rowOf(slug))!.lock).toBeNull();
  }
  const short = await htmlOf(`${at}?note=pass_short`, mine);
  expect(short).toContain(
    '<div class="notice" role="status">Use a password of 8 to 200 characters. Nothing changed.</div>',
  );
  expect(await htmlOf(`${at}?note=pass_match`, mine)).toContain(
    '<div class="notice" role="status">The two passwords are not the same. Nothing changed.</div>',
  );
  // The owner sets the password.
  const set = await send("guard", `${at}/lock`, fields);
  expect(where(set)).toBe(`${at}?note=password`);
  const row = (await rowOf(slug))!;
  expect(JSON.parse(row.lock!).n).toBe(600000);
  expect((await get("/" + slug, visit)).status).toBe(401);
  // The pages show that a password is set. They hold neither the password
  // nor its hash.
  const shut = await htmlOf(`${at}?note=password`, mine);
  const hash = JSON.parse(row.lock!) as { h: string };
  for (const page of [shut, partOf(await htmlOf("/dashboard", mine), slug)])
    for (const value of [password, row.lock!, hash.h])
      expect(page).not.toContain(value);
  expect(shut).toContain(
    '<div class="notice" role="status">The password is set. Each reader of this Plop must enter it.</div>',
  );
  expect(shut).toContain('<button class="secondary">Change password</button>');
  expect(shut).toContain(
    `<form method="post" action="${at}/open"><input type="hidden" name="csrf" value="${await token("guard")}"><button class="danger">Remove the password</button></form>`,
  );
  const listed = partOf(await htmlOf("/dashboard", mine), slug);
  expect(listed).toContain("<span>Password set</span>");
  expect(listed).toContain(
    `<a class="act" href="${at}#password">Change password</a>`,
  );
  // A change makes a new hash and a new generation. It ends each unlock.
  const cookie = cookieOf(await unlock(slug, password));
  expect((await get("/" + slug, { ...visit, Cookie: cookie })).status).toBe(
    200,
  );
  const changed = await send("guard", `${at}/lock`, {
    password: next,
    again: next,
  });
  expect(where(changed)).toBe(`${at}?note=changed`);
  const after = (await rowOf(slug))!;
  expect(after.lock).not.toBe(row.lock);
  expect(JSON.parse(after.lock!).g).not.toBe(JSON.parse(row.lock!).g);
  expect((await get("/" + slug, { ...visit, Cookie: cookie })).status).toBe(
    401,
  );
  expect(await htmlOf(`${at}?note=changed`, mine)).toContain(
    '<div class="notice" role="status">The password is changed. Each reader must enter the new password.</div>',
  );
  // The export holds the files, and neither a password nor a hash.
  const zip = await get(`${at}/export`, mine);
  expect(zip.status).toBe(200);
  const archive = opened(new Uint8Array(await zip.arrayBuffer()));
  const whole = archive
    .map((f) => new TextDecoder().decode(f.bytes))
    .join("\n");
  expect(archive.map((f) => f.name).sort()).toEqual(
    ["manifest.json", ...Object.keys(text).map((n) => `v/1/${n}`)].sort(),
  );
  expect(whole).toContain(text["index.html"]);
  for (const value of [
    password,
    next,
    after.lock!,
    (JSON.parse(after.lock!) as { h: string }).h,
  ])
    expect(whole).not.toContain(value);
  // The owner removes the password after a confirmation.
  const open = await send("guard", `${at}/open`);
  expect(where(open)).toBe(`${at}?note=opened`);
  expect((await rowOf(slug))!.lock).toBeNull();
  const last = await htmlOf(`${at}?note=opened`, mine);
  expect(last).toContain(
    '<div class="notice" role="status">The password is removed. Anyone with the link can read this Plop.</div>',
  );
  expect(last).toContain('<button class="secondary">Set password</button>');
  expect(last).not.toContain("Remove password");
  expect((await get("/" + slug, visit)).status).toBe(200);
  // Nothing is left to remove.
  expect((await send("guard", `${at}/open`)).status).toBe(404);
});

test("a Plop that waits for its payment keeps its password forms", async () => {
  const made = await kept("guard", "The secret plan");
  const slug = slugOf(made);
  const at = `/dashboard/plops/${made.id}`;
  await env.DB.prepare("UPDATE plops SET hold=? WHERE id=?")
    .bind(Date.now(), made.id)
    .run();
  const mine = { Cookie: await browser("guard") };
  expect(await htmlOf(at, mine)).toContain('id="password"');
  expect(
    where(await send("guard", `${at}/lock`, { password, again: password })),
  ).toBe(`${at}?note=password`);
  expect((await get("/" + slug, visit)).status).toBe(401);
  expect(partOf(await htmlOf("/dashboard", mine), slug)).toContain(
    "<span>Password set</span>",
  );
  expect(where(await send("guard", `${at}/open`))).toBe(`${at}?note=opened`);
  expect((await rowOf(slug))!.lock).toBeNull();
});

test("each unlock and each password change is one event without a secret", async () => {
  const made = await kept("guard", "The secret plan");
  const slug = slugOf(made);
  const at = `${root}/dashboard/plops/${made.id}`;
  /** Sends a form through the Worker with the recorder in place. */
  const form = (path: string, fields: Fields, jar = "") =>
    route(
      new Request(path, {
        method: "POST",
        headers: {
          Origin: root,
          "Content-Type": "application/x-www-form-urlencoded",
          ...(jar && { Cookie: jar }),
        },
        body: new URLSearchParams(fields).toString(),
      }),
      recorded,
    );
  const owner = await browser("guard");
  await form(
    `${at}/lock`,
    { csrf: await token("guard"), password, again: password },
    owner,
  );
  expect((await rowOf(slug))!.lock).toBeTruthy();
  points = [];
  const states: number[] = [];
  for (const sent of ["wrong-pass-1", "wrong-pass-2", password])
    states.push(
      (await form(`${root}/${slug}/unlock`, { password: sent })).status,
    );
  expect(states).toEqual([401, 401, 303]);
  await form(
    `${at}/lock`,
    { csrf: await token("guard"), password: next, again: next },
    owner,
  );
  await form(`${at}/open`, { csrf: await token("guard") }, owner);
  // An event names the outcome, and never a password or an identifier.
  const events = points
    .map((p) => p.blobs.slice(0, 3).join(" "))
    .filter((e) => /^(unlock|lock) /.test(e));
  expect(events).toEqual([
    "unlock no wrong",
    "unlock no wrong",
    "unlock ok open",
    "lock ok change",
    "lock ok remove",
  ]);
  for (const p of points) {
    expect(p.indexes[0]).toMatch(/^[0-9a-f]{16}$/);
    expect(p.blobs[6]).toBe("web");
    for (const value of [
      password,
      next,
      "wrong-pass-1",
      "wrong-pass-2",
      made.id,
      slug,
    ])
      expect(JSON.stringify(p)).not.toContain(value);
  }
  for (const p of points.filter((p) => p.blobs[0] === "unlock"))
    expect(p.doubles[0]).toBeGreaterThanOrEqual(0);
});
