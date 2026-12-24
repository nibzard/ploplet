// ABOUTME: Holds the password of a Plop: its salted hash, the page that asks
// ABOUTME: for it, and the signed pass that an unlock gives a reader.
import { baked, cookie } from "../core/account";
import { hmac, matches, network } from "../core/auth";
import { error, missing } from "../core/ax";
import { escape, page } from "../core/ui";
import { brand } from "../brand";
import type { Env } from "../index";
import { mark } from "../metrics";
import { go } from "./account";
import { counted, hourLeft, limited, uncount, type Version } from "./publish";

/** The rounds of PBKDF2 (Password-Based Key Derivation Function) for one password. 600,000 with SHA-256 is the advice of OWASP. */
const rounds = 600000;
/** How long an unlock lasts, in the cookie of a browser and in each pass that comes with it. */
export const unlockLife = 12 * 3600000;
/** The wrong passwords that one hour allows: from one network, and from all networks for one Plop. */
const tries = { network: 10, plop: 30 };
const hour = 3600000;
const jar = "ploplet_unlock";
/** The most Plops that the cookie of a browser keeps a pass for. */
const kept = 5;

/** The stored password of a Plop. `h` opens nothing without the password. */
type Lock = {
  /** The count of rounds of the derivation. */
  n: number;
  /** The salt and the key, each as base64url. */
  s: string;
  h: string;
  /** A random value. A new password makes a new one, and ends each pass. */
  g: string;
};
const base64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const unbase64 = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
const same = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && crypto.subtle.timingSafeEqual(a, b);

/**
 * A password as Ploplet stores it and compares it: in the normal form of
 * Unicode, and without the spaces at its ends. A password that a person
 * copies from a chat keeps a space or a line break at its end.
 */
export const clean = (password: string) => password.normalize("NFC").trim();
/** Makes the key of a password with its salt. */
async function derive(password: string, salt: Uint8Array, n: number) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: salt as BufferSource,
        iterations: n,
        hash: "SHA-256",
      },
      material,
      256,
    ),
  );
}

/** The stored form of a password: a new salt, its key and a new generation. */
export async function lockOf(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const lock: Lock = {
    n: rounds,
    s: base64(salt),
    h: base64(await derive(clean(password), salt, rounds)),
    g: base64(crypto.getRandomValues(new Uint8Array(16))),
  };
  return JSON.stringify(lock);
}

/**
 * The lock of a Plop, when a reader can use it. A form that this Worker
 * did not write opens nothing.
 */
function stored(row: Version) {
  try {
    const lock = JSON.parse(row.lock ?? "null") as Lock | null;
    return lock &&
      Number.isSafeInteger(lock.n) &&
      lock.n > 0 &&
      lock.n <= 2000000 &&
      typeof lock.s === "string" &&
      typeof lock.h === "string" &&
      typeof lock.g === "string"
      ? lock
      : null;
  } catch {
    return null;
  }
}

/** True when `password` opens the Plop. */
export async function unlocks(password: string, row: Version) {
  const lock = stored(row);
  if (!lock || !password || password.length > 200) return false;
  try {
    return same(
      await derive(clean(password), unbase64(lock.s), lock.n),
      unbase64(lock.h),
    );
  } catch {
    return false;
  }
}

// A pass is the time of its end and a signature of this Worker. The
// signature covers the Plop and the generation of its password, so a pass
// opens one Plop only, and a new password ends each pass.
const shape = /^(\d{1,15})\.([a-f0-9]{32})$/;
const signed = (env: Env, row: Version, until: number) =>
  hmac(
    env.PLOPLET_SECRET,
    `view:${row.id}:${stored(row)?.g ?? ""}:${until}`,
  ).then((s) => s.slice(0, 32));

/** A pass that opens the Plop until `until`. */
export async function pass(
  env: Env,
  row: Version,
  until = Date.now() + unlockLife,
) {
  return `${until}.${await signed(env, row, until)}`;
}

/** True when `token` is a pass of this Plop that did not end. */
export async function admits(env: Env, row: Version, token: string) {
  const found = row.lock && token.match(shape);
  if (!found || Number(found[1]) <= Date.now()) return false;
  return matches(found[2], await signed(env, row, Number(found[1])));
}

type Pass = { id: string; token: string };
/** The cookie of a browser holds one pass for each Plop that it unlocked: `id.pass`, the latest first. */
const passes = (header: string | null) =>
  (cookie(header, jar) ?? "")
    .split("~")
    .filter(Boolean)
    .map((entry) => ({
      id: entry.slice(0, entry.indexOf(".")),
      token: entry.slice(entry.indexOf(".") + 1),
    }));
/** The `Set-Cookie` text for the passes of a browser. No pass removes the cookie. */
const jarOf = (list: Pass[], secure: boolean) =>
  baked(
    jar,
    list.length ? list.map((p) => p.id + "." + p.token).join("~") : "",
    list.length ? unlockLife : 0,
    secure,
  );

/**
 * The pass that opens this Plop for the sender of the request, or null.
 * A browser sends its cookie. An agent has no cookie, so `.json` and `.md`
 * also take a pass in `?k=` of their address when `query` is true.
 */
export async function opened(
  env: Env,
  req: Request,
  row: Version,
  query: boolean,
) {
  const asked = query ? new URL(req.url).searchParams.get("k") : null;
  const found = [
    ...(asked ? [asked] : []),
    ...passes(req.headers.get("Cookie"))
      .filter((p) => p.id === row.id)
      .map((p) => p.token),
  ];
  for (const token of found) if (await admits(env, row, token)) return token;
  return null;
}

/** The answer of `.json` and `.md` to a reader that did not unlock the Plop. */
export const locked = (env: Env, slug: string) =>
  error(
    401,
    "locked",
    "This Plop has a password.",
    `Open ${env.APP_ORIGIN}/${slug} in a browser and enter the password there. Never send the password to an agent, a chat or a log.`,
  );

const nav = `<a href="/#pricing">Pricing</a><a href="/SKILL.md">Agent instructions <span aria-hidden="true">↗</span></a>`;
const gateStyle = `
.gate{max-width:40em;padding-block:clamp(32px,8vh,96px)}
.gate h1{font-size:clamp(36px,4.6vw,54px)}
.notice{margin-top:20px;padding:14px 18px;border-radius:16px;background:var(--card);border:1px solid var(--line)}
.gate-form{display:grid;gap:12px;width:min(22rem,100%);margin-top:28px}
.gate-form label{font-weight:600}
.gate-form input{font:inherit;min-height:48px;padding:0 16px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--ink)}
.gate-form input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
`;

/**
 * The page that asks for the password of a Plop. It names nothing of the
 * Plop: no title and no file. Its form must send the origin of this site,
 * so the policy of the page is `same-origin`. The address of the Plop shows
 * this page or its content by the cookie of the reader, so no shared cache
 * can keep either. `note` says why the page came back. `retry` is the number
 * of seconds until a reader may try again.
 */
export function lockPage(
  env: Env,
  slug: string,
  status: number,
  note: string,
  retry = 0,
) {
  return page(brand, {
    status,
    title: "A Plop with a password",
    description:
      "This Plop has a password. Only a reader who enters it can open the Plop.",
    socialTitle: "A Plop with a password · Ploplet",
    socialImage: `${env.APP_ORIGIN}/${escape(slug)}/og.png`,
    nav,
    meta: { robots: "noindex" },
    style: gateStyle,
    headers: {
      "Referrer-Policy": "same-origin",
      "X-Robots-Tag": "noindex",
      Vary: "Accept, Sec-Fetch-Dest, Cookie",
      ...(retry && { "Retry-After": String(retry) }),
    },
    body: `<section class="wrap gate"><h1>This Plop has a password.</h1><p class="lede">Ask the person who sent you the link for the password. You enter it once in this browser, which then stays open for ${unlockLife / hour} hours.</p>${note ? `<p class="notice" role="alert">${note}</p>` : ""}<form method="post" action="/${escape(slug)}/unlock" class="gate-form"><label for="password">Password</label><input id="password" type="password" name="password" autocomplete="current-password" required maxlength="200" autofocus><button class="btn primary">Unlock</button></form></section>`,
  });
}

/**
 * Takes the password that a reader sends for a Plop. Only a form of this
 * site gets an answer. Each wrong password counts for its network and for
 * the Plop. Above a limit, the right password opens nothing until the
 * hour ends. A success counts as no try.
 */
export async function unlock(env: Env, req: Request, row: Version) {
  const ip = req.headers.get("CF-Connecting-IP") ?? "local";
  const began = Date.now();
  const refuse = async (code: string, status: number, note: string) => {
    await mark(env, req, {
      event: "unlock",
      ok: false,
      code,
      plop: row.id,
      ms: Date.now() - began,
    });
    return lockPage(
      env,
      row.slug,
      status,
      note,
      status === 429 ? hourLeft() : 0,
    );
  };
  if (
    req.headers.get("Origin") !== env.APP_ORIGIN ||
    !req.headers
      .get("Content-Type")
      ?.startsWith("application/x-www-form-urlencoded")
  )
    return missing();
  const password = (await req.formData()).get("password");
  const wait = `Too many attempts. Try again in ${Math.ceil(hourLeft() / 60)} minutes.`;
  if (await limited(env, ip, "unlock", tries.network))
    return refuse("limited", 429, wait);
  if (await counted(env, "unlock:" + row.id, tries.plop, hour)) {
    // This try did not reach the password.
    await uncount(env, "unlock:" + network(ip), hour);
    return refuse("limited", 429, wait);
  }
  if (typeof password !== "string" || !(await unlocks(password, row)))
    return refuse("wrong", 401, "That password does not open this Plop.");
  await uncount(env, "unlock:" + network(ip), hour);
  await uncount(env, "unlock:" + row.id, hour);
  const list: Pass[] = [
    { id: row.id, token: await pass(env, row) },
    ...passes(req.headers.get("Cookie")).filter((p) => p.id !== row.id),
  ];
  await mark(env, req, {
    event: "unlock",
    ok: true,
    code: "open",
    plop: row.id,
    ms: Date.now() - began,
  });
  return go(env, env.APP_ORIGIN + "/" + row.slug, [
    jarOf(list.slice(0, kept), env.APP_ORIGIN.startsWith("https:")),
  ]);
}

/**
 * Ends the unlock of a browser for a Plop. The passes of its other Plops
 * stay in its cookie.
 */
export function lockAgain(env: Env, req: Request, row: Version) {
  if (req.headers.get("Origin") !== env.APP_ORIGIN) return missing();
  return go(env, env.APP_ORIGIN + "/" + row.slug, [
    jarOf(
      passes(req.headers.get("Cookie")).filter((p) => p.id !== row.id),
      env.APP_ORIGIN.startsWith("https:"),
    ),
  ]);
}

/**
 * Loads each open viewer of a Plop again. After a change of its password,
 * a viewer then asks for the password.
 */
export const endViews = (env: Env, id: string) =>
  env.ROOM.getByName(id).close("Locked");
