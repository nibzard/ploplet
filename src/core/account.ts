// ABOUTME: Talks to the Letware account Worker for a product, and keeps the
// ABOUTME: signed browser session of an account with a revocation check.
import { hmac, matches } from "./auth";

/** What a product needs to reach the account Worker. */
export type Accounts = {
  /** The service binding to the account Worker. */
  service: Fetcher;
  /** The address of the account Worker for a browser. */
  origin: string;
  /** The token that names the product in each call. */
  token: string;
  /** The secret of the product. It signs the cookies of a browser. */
  secret: string;
  /** The name of the cookie of a signed-in browser. */
  sessionCookie: string;
  /** The name of the cookie that holds an unfinished sign-in. */
  signingCookie: string;
};

/** The answer to one call. `ok` is false when the Worker refuses it or does not answer. */
export type Answer<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; code: string; url?: string };

const minute = 60000;
/** A session lasts this long in the product, whatever the Worker answers in between. */
const sessionLife = 30 * 86400000;
/** The account Worker confirms a session at most this long ago. */
export const refreshAfter = 5 * minute;
/** A sign-in that a browser does not finish ends after this time. */
const signingLife = 10 * minute;

/**
 * Runs one call of the service API. Each call sends JSON and gets JSON. A
 * call that hangs ends after five seconds, so a slow account Worker holds
 * no request of the product.
 */
export async function call<T>(
  a: Accounts,
  name: string,
  body: object,
): Promise<Answer<T>> {
  try {
    const res = await a.service.fetch("https://account.internal/v1/" + name, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + a.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json()) as T & { code?: string; url?: string };
    return res.ok
      ? { ok: true, value: data }
      : {
          ok: false,
          status: res.status,
          code: typeof data.code === "string" ? data.code : "failed",
          url: data.url,
        };
  } catch (err) {
    // The name of an error can hold no token. Its message can.
    console.error("Account call failed:", name, (err as Error).name);
    return { ok: false, status: 503, code: "unavailable" };
  }
}

const base64 = (bytes: Uint8Array) => {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};
const unbase64 = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
const random = (size: number) =>
  base64(crypto.getRandomValues(new Uint8Array(size)));

/** A value with a signature. Only this Worker can make it or change it. */
async function seal(secret: string, kind: string, value: object) {
  const text = base64(new TextEncoder().encode(JSON.stringify(value)));
  return text + "." + (await hmac(secret, kind + ":" + text));
}
async function unseal<T extends object>(
  secret: string,
  kind: string,
  sealed: string | undefined,
): Promise<T | null> {
  const at = sealed?.lastIndexOf(".") ?? -1;
  if (!sealed || at < 1) return null;
  const text = sealed.slice(0, at);
  const proof = await hmac(secret, kind + ":" + text);
  if (!(await matches(sealed.slice(at + 1), proof))) return null;
  try {
    return JSON.parse(new TextDecoder().decode(unbase64(text))) as T;
  } catch {
    return null;
  }
}

/** The value of one cookie of a request, or undefined. */
export function cookie(header: string | null, name: string) {
  const prefix = name + "=";
  return header
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
}

/** The text of one `Set-Cookie` header. An empty value removes the cookie. */
export function baked(
  name: string,
  value: string,
  maxAge: number,
  secure: boolean,
) {
  const life = Math.max(0, Math.floor(maxAge / 1000));
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${life}${secure ? "; Secure" : ""}`;
}

/** A signed-in browser. `chk` is the time of the last answer of the account Worker. */
export type Session = {
  sid: string;
  acct: string;
  exp: number;
  chk: number;
  /** The mail address of the account, as the account Worker gave it. */
  mail?: string;
};
/** The mail address of an account in an answer of the account Worker. */
const mailOf = (value: { email?: unknown }) =>
  typeof value.email === "string" ? { mail: value.email } : {};

/** The session of a request, if its cookie has a signature of this Worker. */
export async function session(
  a: Accounts,
  header: string | null,
): Promise<Session | null> {
  const found = await unseal<Session>(
    a.secret,
    "session",
    cookie(header, a.sessionCookie),
  );
  return found &&
    typeof found.sid === "string" &&
    typeof found.acct === "string" &&
    found.chk <= Date.now() &&
    Date.now() < found.exp
    ? found
    : null;
}

/** The `Set-Cookie` text of a session. Null removes the cookie. */
export async function sessionCookie(
  a: Accounts,
  current: Session | null,
  secure: boolean,
) {
  if (!current) return baked(a.sessionCookie, "", 0, secure);
  return baked(
    a.sessionCookie,
    await seal(a.secret, "session", current),
    current.exp - Date.now(),
    secure,
  );
}

export type Checked =
  /** `email` is the address that the account Worker gave with its answer. */
  | { state: "live"; session: Session; email?: string }
  | { state: "ended" }
  | { state: "paused" };

/**
 * Tells whether the account Worker still knows a session. A confirmation
 * that is younger than five minutes stands. A later check that fails
 * pauses the account until a check succeeds. `force` asks the Worker on
 * each call, which a billing or an ownership change needs.
 */
export async function checked(
  a: Accounts,
  current: Session,
  force = false,
): Promise<Checked> {
  if (Date.now() >= current.exp) return { state: "ended" };
  if (!force && Date.now() < current.chk + refreshAfter)
    return { state: "live", session: current };
  const res = await call<{ account: string; email: string }>(a, "session", {
    session: current.sid,
  });
  if (!res.ok) return { state: res.status === 401 ? "ended" : "paused" };
  // A session of another account is not this one.
  return res.value.account === current.acct
    ? {
        state: "live",
        session: { ...current, chk: Date.now(), ...mailOf(res.value) },
        email:
          typeof res.value.email === "string" ? res.value.email : undefined,
      }
    : { state: "ended" };
}

/** A form token that only this site can make for one session. A form sends it back. */
export const csrf = (a: Accounts, sid: string) => hmac(a.secret, "csrf:" + sid);

type Signing = { v: string; s: string; n: string };

/** The product as the account Worker knows it. */
export type Product = {
  /** The identifier of the product in the account Worker. */
  id: string;
  /** The exact browser callback of the product. */
  callback: string;
};

/**
 * Starts a sign-in. The account Worker gets a challenge of PKCE (Proof of
 * Key Code Exchange). The proof stays in a cookie that ends after ten
 * minutes. `next` is a path of this site.
 */
export async function signIn(
  a: Accounts,
  product: Product,
  next: string,
  secure: boolean,
) {
  const v = random(32);
  const s = random(16);
  const challenge = base64(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)),
    ),
  );
  const query = new URLSearchParams({
    product: product.id,
    redirect_uri: product.callback,
    state: s,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return {
    url: `${a.origin}/signin?${query}`,
    cookie: baked(
      a.signingCookie,
      await seal(a.secret, "signing", { v, s, n: next }),
      signingLife,
      secure,
    ),
  };
}

/**
 * Ends a sign-in that the account Worker sent back. Null when the browser
 * brings no proof, a wrong state, a used code, or a `next` that is not a
 * path of this site.
 */
export async function finish(
  a: Accounts,
  product: Product,
  code: string | null,
  state: string | null,
  header: string | null,
  safe: (path: string) => boolean,
) {
  const proof = await unseal<Signing>(
    a.secret,
    "signing",
    cookie(header, a.signingCookie),
  );
  if (!proof || !code || !state || proof.s !== state || !safe(proof.n))
    return null;
  const res = await call<{ account: string; session: string; email: string }>(
    a,
    "token",
    { code, verifier: proof.v, redirect_uri: product.callback },
  );
  if (
    !res.ok ||
    typeof res.value.account !== "string" ||
    typeof res.value.session !== "string"
  )
    return null;
  const now = Date.now();
  return {
    session: {
      sid: res.value.session,
      acct: res.value.account,
      exp: now + sessionLife,
      chk: now,
      ...mailOf(res.value),
    },
    email: res.value.email,
    next: proof.n,
  };
}
