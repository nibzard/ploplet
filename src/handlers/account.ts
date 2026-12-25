// ABOUTME: Connects Ploplet to the account Worker: the Pro coverage of an
// ABOUTME: account, the browser session, and the pages that sign in and out.
import {
  baked,
  call,
  checked,
  csrf,
  finish,
  session,
  sessionCookie,
  signIn,
  type Accounts,
  type Session,
} from "../core/account";
import { error, missing } from "../core/ax";
import { handle as dashboard } from "./dashboard";
import { escape, page } from "../core/ui";
import type { Env } from "../index";
import { brand } from "../brand";

/** The account Worker of this deployment. Null when accounts are off. */
export function accounts(env: Env): Accounts | null {
  const { ACCOUNT, ACCOUNT_ORIGIN, ACCOUNT_TOKEN } = env;
  return ACCOUNT && ACCOUNT_ORIGIN && ACCOUNT_TOKEN
    ? {
        service: ACCOUNT,
        origin: ACCOUNT_ORIGIN,
        token: ACCOUNT_TOKEN,
        secret: env.PLOPLET_SECRET,
        sessionCookie: "ploplet_session",
        signingCookie: "ploplet_signin",
      }
    : null;
}

const product = (env: Env) => ({
  id: "ploplet",
  callback: env.APP_ORIGIN + "/auth/callback",
});

export type State =
  | "free"
  | "pending"
  | "active"
  | "unknown"
  /** The account Worker did not answer. */
  | "down";
export type Change = {
  at: number;
  event: string;
  state: string;
  price: string | null;
  start: number | null;
  end: number | null;
};
export type Plan = {
  state: State;
  price: string | null;
  start: number | null;
  end: number | null;
  /** A next charge is scheduled. */
  renew: boolean;
  revision: number;
  checked_at: number;
  history: Change[];
};
export type Offer = {
  price: string;
  product: string;
  amount: number | null;
  currency: string | null;
  interval: string | null;
};
export type Coverage = { plan: Plan; prices: Offer[] };

const states: State[] = ["free", "pending", "active", "unknown"];
const noPlan = (state: State): Plan => ({
  state,
  price: null,
  start: null,
  end: null,
  renew: false,
  revision: 0,
  checked_at: 0,
  history: [],
});

/**
 * Reads the plan of an account and the prices. A Worker that refuses or
 * does not answer gives the state `down`. `refresh` asks Polar for the
 * current state, which a checkout and a return from Polar need.
 */
export async function coverage(
  env: Env,
  account: string,
  refresh = false,
): Promise<Coverage> {
  const a = accounts(env);
  const res = a
    ? await call<Coverage>(a, "coverage", {
        account,
        ...(refresh && { refresh: true }),
      })
    : null;
  const plan = res?.ok ? res.value.plan : undefined;
  return {
    plan:
      !plan || !states.includes(plan.state)
        ? noPlan("down")
        : { ...noPlan(plan.state), ...plan, history: plan.history ?? [] },
    prices: res?.ok && Array.isArray(res.value.prices) ? res.value.prices : [],
  };
}

/**
 * The answer to an update of a permanent Plop, or null when the account has
 * Pro. `why` and `next` replace its text for another action that needs Pro.
 * Without a confirmed plan, no new version of a permanent Plop is stored, and
 * the Plop stays as it is.
 */
export async function paid(
  env: Env,
  account: string,
  why = "This Plop is permanent. An update needs a Pro plan.",
  next = "Renew Pro on the dashboard, or publish the files as a new temporary Plop.",
) {
  const { state } = (await coverage(env, account)).plan;
  if (state === "active") return null;
  if (state === "free") return error(402, "pro_required", why, next);
  if (state === "pending")
    return error(
      402,
      "payment_pending",
      "The Pro payment is not confirmed yet.",
      "Try again in a few minutes.",
    );
  return error(
    503,
    "account_unavailable",
    "The account service does not answer now. The Plop is unchanged.",
    "Try again later.",
  );
}

export type Viewer =
  | { state: "out" }
  /** The account Worker did not answer, so account pages wait. */
  | { state: "paused" }
  /** `email` is set when the account Worker answered this request. */
  | { state: "live"; session: Session; email?: string };

/** Reads the session of a browser request and checks it when its last check is old. */
export async function viewer(
  env: Env,
  req: Request,
  force = false,
): Promise<Viewer> {
  const a = accounts(env);
  const current = a && (await session(a, req.headers.get("Cookie")));
  if (!a || !current) return { state: "out" };
  const result = await checked(a, current, force);
  return result.state === "live"
    ? result
    : result.state === "ended"
      ? { state: "out" }
      : { state: "paused" };
}

const https = (env: Env) => env.APP_ORIGIN.startsWith("https:");

/** A redirect with new cookies. Each cookie is one header value. */
export function go(
  env: Env,
  where: string,
  cookies: string[],
  status: 303 | 302 = 303,
) {
  return new Response(null, {
    status,
    headers: [
      ["Location", where],
      ["Cache-Control", "no-store"],
      ...cookies.map((c) => ["Set-Cookie", c]),
    ],
  });
}

/** The cookie of a session, as a request made it current. */
export const fresh = (env: Env, current: Session) =>
  sessionCookie(accounts(env)!, current, https(env));

/**
 * Reads a form that a page of this site sent. Null when another site sent
 * it, or when its form token is not the token of the session.
 */
export async function form(
  env: Env,
  req: Request,
  live: Session,
): Promise<Record<string, string> | null> {
  if (req.headers.get("Origin") !== env.APP_ORIGIN) return null;
  if (
    !req.headers
      .get("Content-Type")
      ?.startsWith("application/x-www-form-urlencoded")
  )
    return null;
  const data = await req.formData();
  if (data.get("csrf") !== (await csrf(accounts(env)!, live.sid))) return null;
  return Object.fromEntries(
    [...data].flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
  );
}

/** A path of this site that a sign-in may continue on. */
export const safe = (path: string) =>
  path === "/dashboard" || /^\/claim\/[A-Za-z0-9_-]{22}$/.test(path);

/** A time in words as a date in UTC, for example `December 24, 2026`. */
export const day = (at: number) =>
  new Date(at).toLocaleDateString("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  });
/** A time in words with its hour in UTC, for example `Dec 24, 2026, 3:04 PM UTC`. */
export const moment = (at: number) =>
  new Date(at).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }) + " UTC";
/** The price of an offer in words, for example `$59.00 a year`. Polar gives cents. */
export const price = (offer: Offer) =>
  [
    typeof offer.amount === "number" && offer.currency
      ? new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: offer.currency,
        }).format(offer.amount / 100)
      : "",
    { year: "a year", month: "a month" }[offer.interval ?? ""] ?? "",
  ]
    .filter(Boolean)
    .join(" ");

const nav = `<a href="/#pricing">Pricing</a><a href="/SKILL.md">Agent instructions <span aria-hidden="true">↗</span></a>`;

// The pages of an account use one sheet: a plan card and one list.
const style = `
.sheet{width:min(1100px,100% - 48px);margin-inline:auto;padding-block:clamp(20px,4vh,44px) 72px}
.sheet h1{font-size:clamp(36px,4.6vw,54px)}
.sheet h2{font-size:24px;margin-bottom:12px}
.head{display:flex;align-items:end;justify-content:space-between;gap:12px 24px;flex-wrap:wrap}
.who{margin-top:8px;font-size:15px;color:var(--muted)}
.notice{margin-top:20px;padding:16px 22px;border-radius:18px;background:var(--card);border:1px solid var(--line)}
.plan{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px 24px;align-items:center;margin-top:28px;padding:24px 28px;border-radius:24px;background:var(--card);overflow-wrap:anywhere}
.plan p{color:var(--muted);font-size:15px}
.plan ul{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:4px;font-size:15px;color:var(--muted)}
.plan form{display:grid;gap:10px;justify-items:end}
.plan form p{font-size:15px}
.choices{display:grid;gap:8px}
.choice{display:flex;align-items:center;gap:12px;min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:14px;background:var(--soft);color:var(--ink);font-size:15px;font-weight:600;cursor:pointer}
.choice:has(input:checked){border-color:var(--accent)}
.choice input{width:20px;height:20px;margin:0;accent-color:var(--accent)}
.plops{list-style:none;margin:40px 0 0;padding:0;border-top:1px solid var(--line)}
.plop{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px 24px;padding:22px 0;border-bottom:1px solid var(--line)}
.plop h3{font-size:21px;overflow-wrap:anywhere}
.plop h3 a{color:var(--ink);text-decoration:none}
.plop h3 a:hover{text-decoration:underline}
.meta{display:flex;flex-wrap:wrap;gap:4px 32px;overflow:hidden;margin-top:6px;font-size:14px;color:var(--muted)}
.meta b{font-weight:600;color:var(--accent)}
.meta>*{position:relative;margin-left:-18px;padding-left:18px}
.meta>*::before{content:"·";position:absolute;left:0;opacity:.6}
.acts{display:flex;flex-wrap:wrap;align-content:start;align-items:center;gap:2px;justify-content:flex-end}
.acts form{display:contents}
.act{min-height:44px;display:inline-flex;align-items:center;justify-content:flex-start;padding-inline:12px;font-size:14px;font-weight:550;color:var(--ink);text-decoration:none;border-radius:12px;cursor:pointer;list-style:none;background:none;border:0;font-family:inherit}
summary.act::-webkit-details-marker{display:none}
.act:hover{background:var(--soft)}
.acts .danger{color:var(--accent)}
.ask{display:grid;gap:10px;padding:14px 18px;border-radius:18px;background:var(--soft)}
.ask label,.pass label{display:grid;gap:4px;font-size:14px;font-weight:600}
.ask input,.pass input{font:inherit;min-height:44px;padding:0 16px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--ink)}
.acts .ask button,.acts .ask a{background:var(--card);border:1px solid var(--line)}
.acts .ask :is(button,a):hover{border-color:var(--accent)}
.empty{margin-top:40px;padding:36px 32px;border:1px dashed var(--line);border-radius:26px}
.empty p{color:var(--muted)}
.empty code{overflow-wrap:anywhere}
.page{display:flex;gap:8px;justify-content:center;margin-top:36px}
.page span,.page a{min-height:44px;display:inline-flex;align-items:center;padding-inline:14px;border-radius:12px;color:var(--ink);text-decoration:none;font-size:15px}
.page a:hover{background:var(--soft)}
.sheet .btn{font-size:15px}
.acts details{max-width:340px}
.acts details:open{flex-basis:100%}
.acts .ask p{font-size:15px;color:var(--muted)}
.sheet section{margin-top:44px}
.sheet section>p{max-width:72ch}
.sheet section>.plops{margin-top:18px}
.key{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.key code{font-size:15px;padding:8px 12px}
.pass{display:grid;grid-template-columns:repeat(2,minmax(0,18rem)) auto;gap:12px;align-items:end;max-width:100%;margin-top:16px}
.pass button{min-height:44px}
.acts.start{justify-content:flex-start;margin-top:16px}
@media(min-width:1001px){.stack{flex-direction:column;align-items:flex-end}.stack details:open{flex-basis:auto}}
@media(max-width:1000px){.plop,.plan{grid-template-columns:1fr}.plop>.acts,.stack{display:grid;grid-template-columns:repeat(3,minmax(max-content,1fr));justify-content:start;margin-inline-start:-12px}.plop>.acts details:open,.stack details:open{grid-column:1/-1;max-width:none;contain:inline-size}.plan>.acts{justify-content:flex-start}}
@media(max-width:720px){.sheet{width:calc(100% - 32px)}.pass{grid-template-columns:1fr}}
`;

/**
 * A page of an account: the site header and footer around one sheet. A
 * signed-in request gets its cookie back as it made the session current.
 * Search engines do not read these pages. No other site learns the address
 * of a page. The policy is `same-origin` and not `no-referrer`: a browser
 * sends `Origin: null` with each form of a page that has `no-referrer`,
 * and then `form` refuses that form.
 */
export async function show(
  env: Env,
  live: Session | null,
  title: string,
  body: string,
  status?: number,
  script = "",
) {
  const res = page(brand, {
    status,
    title,
    nav,
    style,
    script,
    meta: { robots: "noindex" },
    headers: { "Referrer-Policy": "same-origin", "X-Robots-Tag": "noindex" },
    body: `<div class="sheet">${body}</div>`,
  });
  if (live) res.headers.append("Set-Cookie", await fresh(env, live));
  return res;
}

export const offline = "The account service does not answer now.";

/**
 * The page that sends a browser on to the payment provider. A form of this
 * site can not end there: the policy of a page limits its forms to this
 * site, and a browser applies that limit also to the redirect after a
 * form. The page goes on with a link, and its script goes on at once.
 * `title` names the page: a payment, or the customer portal of Polar.
 */
export const onward = (
  env: Env,
  live: Session,
  url: string,
  title = "Continue to the payment",
) =>
  show(
    env,
    live,
    title,
    message(
      title,
      "Ploplet sends you to Polar, its payment provider.",
      `<a class="btn primary" href="${escape(url)}">Continue</a>`,
    ),
    undefined,
    `location.replace(${JSON.stringify(url).replaceAll("<", "\\u003c")})`,
  );

/** The body of a page with one message and optional actions. */
export const message = (h1: string, text: string, actions = "") =>
  `<h1 style="font-size:clamp(32px,4vw,46px)">${h1}</h1><p class="lede" style="font-size:18px;margin-top:14px">${text}</p>${
    actions && `<p class="row" style="margin-top:28px">${actions}</p>`
  }`;

/**
 * The header of a page of an account: its title, the account, the form
 * that signs out, and `acts`, more actions in HTML.
 */
export const head = (
  h1: string,
  email: string | undefined,
  token: string,
  acts = "",
) =>
  `<div class="head"><div><h1 style="font-size:clamp(32px,4vw,46px)">${h1}</h1><p class="who">Signed in as <b>${escape(email ?? "a Letware account")}</b></p></div><div class="row">${acts}<form method="post" action="/logout"><input type="hidden" name="csrf" value="${token}"><button class="btn secondary">Sign out</button></form></div></div>`;

/** The page of an account page when the account Worker does not answer. */
export const paused = (env: Env) =>
  show(
    env,
    null,
    offline,
    `<h1>${offline}</h1><p class="lede">Your Plops are safe. Try again in a few minutes.</p>`,
    503,
  );

/** Sends a browser to the account Worker. A browser that is signed in goes on at once. */
async function login(env: Env, req: Request, url: URL) {
  const a = accounts(env)!;
  const next = url.searchParams.get("next") ?? "/dashboard";
  const where = env.APP_ORIGIN + (safe(next) ? next : "/dashboard");
  if ((await viewer(env, req)).state === "live") return go(env, where, []);
  const start = await signIn(
    a,
    product(env),
    safe(next) ? next : "/dashboard",
    https(env),
  );
  return go(env, start.url, [start.cookie]);
}

/** Ends the sign-in that the account Worker sent back. The redirect alone grants nothing. */
async function callback(env: Env, req: Request, url: URL) {
  const a = accounts(env)!;
  const done = await finish(
    a,
    product(env),
    url.searchParams.get("code"),
    url.searchParams.get("state"),
    req.headers.get("Cookie"),
    safe,
  );
  const secure = https(env);
  if (!done) {
    const res = await show(
      env,
      null,
      "Sign-in did not complete",
      `<h1>That sign-in did not complete.</h1><p class="lede">The link is old, or it was used already. Start again.</p><p class="row" style="margin-top:28px"><a class="btn primary" href="/login">Sign in again</a></p>`,
      403,
    );
    res.headers.append("Set-Cookie", baked(a.signingCookie, "", 0, secure));
    return res;
  }
  return go(env, env.APP_ORIGIN + done.next, [
    await sessionCookie(a, done.session, secure),
    baked(a.signingCookie, "", 0, secure),
  ]);
}

/** Ends the session here and at the account Worker. */
async function signOut(env: Env, req: Request) {
  const a = accounts(env)!;
  const secure = https(env);
  const state = await viewer(env, req);
  if (state.state !== "live")
    return go(env, env.APP_ORIGIN + "/", [
      baked(a.sessionCookie, "", 0, secure),
    ]);
  const data = await form(env, req, state.session);
  if (!data) return missing();
  await call(a, "session/end", { session: state.session.sid });
  return go(env, env.APP_ORIGIN + "/", [baked(a.sessionCookie, "", 0, secure)]);
}

/**
 * The pages of a signed-in browser, and after them the dashboard. Null
 * when the address is not one of them. Without the account Worker, each of
 * these addresses is unknown.
 */
export async function handle(
  req: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  const { pathname: path } = url;
  const mine = ["/login", "/auth/callback", "/logout"].includes(path);
  if (!accounts(env)) return mine ? missing() : null;
  if (req.method === "GET" && path === "/login") return login(env, req, url);
  if (req.method === "GET" && path === "/auth/callback")
    return callback(env, req, url);
  if (req.method === "POST" && path === "/logout") return signOut(env, req);
  return dashboard(req, env, url);
}
