// ABOUTME: The pages of a signed-in browser: every Plop of the account with
// ABOUTME: its actions, the plan of the account, and the exports.
import { call, csrf, type Session } from "../core/account";
import { limits, missing, proLimits } from "../core/ax";
import type { Asset } from "../core/r2";
import { escape } from "../core/ui";
import type { Env } from "../index";
import { mark, track, type Mark } from "../metrics";
import {
  accounts,
  coverage,
  day,
  form,
  fresh,
  go,
  head,
  message,
  moment,
  onward,
  paused,
  price,
  show,
  viewer,
  type Offer,
  type Plan,
} from "./account";
import { exportAll, exportOwned } from "./export";
import { grant, settle } from "./keep";
import { clean, endViews, lockOf, unlockLife } from "./lock";
import { discard, persist, type Version } from "./publish";

const id = "([0-9a-f-]{36})";
const single = new RegExp(`^/dashboard/plops/${id}$`);
const alter = new RegExp(
  `^/dashboard/plops/${id}/(delete|keep|keys|revoke|lock|open)$`,
);
const taken = new RegExp(`^/dashboard/plops/${id}/export$`);
const older = new RegExp(
  `^/dashboard/plops/${id}/versions/([1-9]\\d*)/remove$`,
);
const paying = /^\/dashboard\/(checkout|portal|cancel|resume|check)$/;
/** The Plops on one page of the list. */
const each = 50;

/** The message of a page after an action, by the word in `?note=`. */
const notes: Record<string, string> = {
  kept: "Your Pro plan is active. Your Plops stay at their links.",
  permanent: "The Plop is permanent. It stays at its link.",
  upgrade:
    "A permanent Plop needs a Pro plan. Nothing changed. Your plan is at the top of the list of your Plops.",
  deleted: "The Plop is deleted.",
  waiting:
    "The Plop waits for its payment. It can be deleted when the payment ends.",
  version: "The version is removed.",
  key: "The key is revoked. An agent that holds it cannot update this Plop anymore.",
  cancelled: "Your plan does not renew anymore. Your kept Plops stay live.",
  resumed: "Your plan renews again.",
  checkout:
    "The payment did not start. Nothing was paid. Try again in a moment.",
  provider:
    "The payment provider does not answer now. Nothing changed. Try again in a few minutes.",
  down: "The account service does not answer now. Nothing changed. Try again in a few minutes.",
  unchanged: "Nothing changed. Try again in a moment.",
  password: "The password is set. Each reader of this Plop must enter it.",
  changed: "The password is changed. Each reader must enter the new password.",
  opened: "The password is removed. Anyone with the link can read this Plop.",
  pass_short: "Use a password of 8 to 200 characters. Nothing changed.",
  pass_match: "The two passwords are not the same. Nothing changed.",
};
const notice = (word: string | null) =>
  notes[word ?? ""]
    ? `<div class="notice" role="status">${escape(notes[word!])}</div>`
    : "";

/** Each event of the dashboard comes from a browser. A GET of a page sends no Origin header, so the channel is set here. */
const fromBrowser = (env: Env, req: Request, m: Mark) =>
  mark(env, req, { channel: "web", ...m });

/** A size in words: bytes up to 1 KiB, then KiB, then MiB. */
const sizeOf = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${Math.round(bytes / 1024)} KiB`
      : `${(bytes / 1048576).toFixed(1)} MiB`;

/** A Plop as the list and its page show it: its row and its newest version. */
type Shown = Pick<
  Version,
  | "id"
  | "slug"
  | "updated"
  | "expires"
  | "permanent"
  | "lock"
  | "hold"
  | "version"
  | "title"
  | "manifest"
> & {
  /** The versions that the Plop keeps. */
  kept: number;
  /** The Plops that the account has. Each row of a page of the list has it. */
  total: number;
};
type Rev = {
  version: number;
  title: string;
  committed: number;
  manifest: string;
};
/** The update keys of a Plop: the identifier and the time of each one. */
const keysOf = (row: Version) =>
  JSON.parse(row.grants || "[]") as { id: string; at: number }[];

/** The address of a Plop: its link without the scheme. */
const address = (env: Env, slug: string) =>
  env.APP_ORIGIN.replace(/^https?:\/\//, "") + "/" + slug;

/** The state of a Plop in words: its link, its last change, its versions, its size, its retention and its lock. */
function facts(env: Env, row: Shown) {
  const files = JSON.parse(row.manifest) as Asset[];
  const versions =
    row.kept === row.version
      ? `${row.kept} version${row.kept === 1 ? "" : "s"}`
      : `Version ${row.version}, ${row.kept} kept`;
  return [
    `<span class="addr">${escape(address(env, row.slug))}</span>`,
    `<span>Updated ${moment(row.updated)}</span>`,
    `<span>${versions}</span>`,
    `<span>${sizeOf(files.reduce((n, f) => n + f.size, 0))}</span>`,
    // A Plop that waits for its payment says so in place of its retention.
    row.hold !== null
      ? "<span><b>Payment pending</b></span>"
      : `<span>${
          row.permanent
            ? "Permanent"
            : `${row.expires > Date.now() ? "Expires" : "Expired"} ${day(row.expires)}`
        }</span>`,
    `<span>${row.lock ? "Password set" : "No password"}</span>`,
  ].join("");
}

/** A disclosure that asks for a confirmation. Its form sends `field` too. */
const ask = (
  token: string,
  path: string,
  label: string,
  text: string,
  button = label,
  field = "",
) =>
  `<details><summary class="danger act">${label}</summary><div class="ask"><p>${text}</p><form method="post" action="${path}"><input type="hidden" name="csrf" value="${token}">${field}<button class="danger">${button}</button></form></div></details>`;

/**
 * The actions on one Plop. `at` is the address of its page. A row of the
 * list links to that page with **Manage** and shows the actions in a line.
 * The page of one Plop shows them in a column. **Keep** makes a temporary
 * Plop permanent. A password belongs to a Plop that does not expire. A Plop
 * that waits for its payment cannot be kept or deleted.
 */
function actions(
  env: Env,
  row: Shown,
  token: string,
  at: string,
  list: boolean,
) {
  const link = env.APP_ORIGIN + "/" + row.slug;
  const end =
    row.hold !== null
      ? `<form method="post" action="/dashboard/check"><input type="hidden" name="csrf" value="${token}"><button class="act">Check again</button></form>`
      : ask(
          token,
          at + "/delete",
          "Delete",
          "This removes every version and every file of the Plop for good. Download it first if you want a copy.",
          "Delete this Plop",
        );
  const word = row.permanent
    ? `<a class="act" href="${at}#password">${row.lock ? "Change password" : "Set password"}</a>`
    : row.hold === null
      ? `<form method="post" action="${at}/keep"><input type="hidden" name="csrf" value="${token}"><button class="act">Keep</button></form>`
      : "";
  return `<div class="acts${list ? "" : " stack"}"><a class="act" href="/${escape(row.slug)}">Open</a><button type="button" class="act" data-copy="${escape(link)}">Copy link</button><a class="act" href="${at}/export">Download</a>${word}${list ? `<a class="act" href="${at}">Manage</a>` : ""}${end}</div>`;
}

/** The plan of the account, with the actions that change it. `prices` are the offers that the account Worker gives. */
function planCard(plan: Plan, prices: Offer[], token: string) {
  const post = (act: string, label: string, inner = "", primary = false) =>
    `<form method="post" action="/dashboard/${act}"><input type="hidden" name="csrf" value="${token}">${inner}<button class="${primary ? "primary" : "secondary"}">${label}</button></form>`;
  const again = post("check", "Check again");
  const portal = post("portal", "Manage subscription");
  const end = plan.end ? day(plan.end) : "the end of the paid period";
  const offer = prices.find((o) => o.price === plan.price);
  let text: string;
  let acts: string;
  if (plan.state === "free" && prices.length) {
    // The first charge is on the day of payment. Each next one is one
    // period later.
    const next = (interval: string | null) => {
      const date = new Date();
      if (interval === "year") date.setUTCFullYear(date.getUTCFullYear() + 1);
      else date.setUTCMonth(date.getUTCMonth() + 1);
      return day(date.getTime());
    };
    text = `<h2>You are on Free</h2><p>Pro keeps a Plop at its link for the operating life of Ploplet, with:</p><ul><li>Permanent Plops without a fixed count, under fair use. Each Plop that you have now becomes permanent</li><li>A password for each Plop</li><li>${proLimits.version_bytes / 1048576} MiB and ${proLimits.versions} versions for each Plop</li><li>Updates from any machine or CI runner</li><li>A full export at any time, also after a cancellation</li></ul><p>A plan renews on the day of payment, then on the same day each period. If you pay today: ${prices.map((o) => `${o.interval === "year" ? "yearly" : "monthly"} on <b>${next(o.interval)}</b>`).join(", ")}. Cancel any time. Kept links stay live, and you can always export them.</p>`;
    acts = post(
      "checkout",
      "Upgrade to Pro",
      `<div class="choices">${prices.map((o, i) => `<label class="choice"><input type="radio" name="price" value="${escape(o.price)}"${i ? "" : " checked"}>${escape(price(o))}</label>`).join("")}</div>`,
      true,
    );
  } else if (plan.state === "free") {
    text =
      "<h2>You are on Free</h2><p>Pro is not on sale yet. Temporary Plops work as before, and export is free.</p>";
    acts = '<a class="btn secondary" href="/#pricing">Join the waitlist</a>';
  } else if (plan.state === "pending") {
    // An open checkout gives its link again for each of its prices.
    const open = prices.some((o) => o.price === plan.price)
      ? (plan.price ?? "")
      : (prices[0]?.price ?? "");
    text =
      "<h2>Payment pending</h2><p>The payment provider did not confirm your payment yet. Nothing is lost: your Plop waits for it.</p>";
    acts =
      (prices.length
        ? post(
            "checkout",
            "Continue payment",
            `<input type="hidden" name="price" value="${escape(open)}">`,
            true,
          )
        : "") + again;
  } else if (plan.state === "active" && plan.renew) {
    text = `<h2>You have Pro</h2><p>Your plan renews on <b>${end}</b>${offer ? ` for ${escape(price(offer))}` : ""}.</p><p>Cancel any time: kept links stay live, and you can always export them.</p>`;
    acts =
      portal +
      ask(
        token,
        "/dashboard/cancel",
        "Cancel",
        `Cancel the next charge? Your plan runs until ${end}. Kept links stay live and keep their passwords. From ${end}, updates need an active plan. Export, delete and password changes stay free.`,
        "Cancel the plan",
      );
  } else if (plan.state === "active") {
    text = `<h2>You have Pro until ${end}</h2><p>Your plan does not renew. After that date, kept links stay live with their passwords. Updates need an active plan. Export, delete and password changes stay free.</p>`;
    acts = post("resume", "Renew again", "", true) + portal;
  } else {
    text = `<h2>Your plan is not available now</h2><p>${
      plan.state === "unknown"
        ? "The payment provider did not answer for a day. Your Plops stay as they are. Nothing becomes permanent, and nothing is deleted, until the plan is known."
        : "The account service does not answer. Your Plops are safe."
    }</p>`;
    acts = again;
  }
  return `<div class="plan"><div>${text}</div><div class="acts">${acts}</div></div>`;
}

/** The page number that the address of the list names. The least is 1. */
const numberOf = (asked: string | null) => {
  const n = Number(asked);
  return Number.isSafeInteger(n) && n > 1 ? n : 1;
};

/** The links to the pages before and after, when the list has more than one page. */
function pager(page: number, total: number, next: boolean) {
  if (total <= each) return "";
  const last = Math.ceil(total / each);
  return `<nav class="page" aria-label="Pages of the list">${
    page > 1 ? `<a href="/dashboard?page=${page - 1}" rel="prev">Newer</a>` : ""
  }<span>Page ${page} of ${last}</span>${
    next ? `<a href="/dashboard?page=${page + 1}" rel="next">Older</a>` : ""
  }</nav>`;
}

/**
 * The list of the Plops of the account, the latest change first, and the
 * plan of the account. A Plop that waits for its payment reads the plan
 * again, so that a confirmed payment saves the Plop at once. An account
 * with Pro keeps each of its Plops here. A list that does not load gives
 * its own page.
 */
async function home(
  env: Env,
  req: Request,
  url: URL,
  session: Session,
  email: string | undefined,
) {
  const account = session.acct;
  const began = Date.now();
  try {
    const token = await csrf(accounts(env)!, session.sid);
    const held = await env.DB.prepare(
      "SELECT 1 FROM plops WHERE owner=? AND hold IS NOT NULL LIMIT 1",
    )
      .bind(account)
      .first();
    const { plan, prices } = await coverage(env, account, !!held);
    const saved = await settle(env, account, plan.state);
    const page = numberOf(url.searchParams.get("page"));
    const { results } = await env.DB.prepare(
      `SELECT p.id,p.slug,p.updated,p.expires,p.permanent,p.lock,p.hold,
         v.version,v.title,v.manifest,
         (SELECT COUNT(*) FROM plop_versions c WHERE c.id=p.id) AS kept,
         COUNT(*) OVER () AS total
       FROM plops p JOIN plop_versions v ON v.id=p.id
       WHERE p.owner=? AND (p.permanent=1 OR p.expires>?)
         AND v.version=(SELECT MAX(version) FROM plop_versions m WHERE m.id=p.id)
       ORDER BY p.updated DESC,p.id DESC LIMIT ${each + 1} OFFSET ?`,
    )
      .bind(account, Date.now(), (page - 1) * each)
      .all<Shown>();
    await fromBrowser(env, req, {
      event: "dashboard",
      code: "list",
      account,
      plan: plan.state,
      ms: Date.now() - began,
    });
    // A page past the last one has nothing. The list starts again at its first page.
    if (page > 1 && !results.length)
      return go(env, env.APP_ORIGIN + "/dashboard", [
        await fresh(env, session),
      ]);
    const rows = results.slice(0, each);
    const list = rows.length
      ? `<h2 class="sr">Plops</h2><ul class="plops">${rows
          .map((row) => {
            const at = `/dashboard/plops/${row.id}`;
            return `<li class="plop"><div><h3><a href="/${escape(row.slug)}">${escape(row.title)}</a></h3><p class="meta">${facts(env, row)}</p></div>${actions(env, row, token, at, true)}</li>`;
          })
          .join("")}</ul>${pager(page, rows[0].total, results.length > each)}`
      : '<div class="empty"><h2>You have no Plops here yet</h2><p>Publish a file or a folder with an agent or with the Ploplet command line. On a machine where you signed in with <code>ploplet login</code>, each Plop that you publish shows up here.</p><p>Made a Plop without an account? To keep it in this account, run <code>ploplet keep &lt;link&gt;</code> on the machine that published it. Then open the link that the command prints.</p></div>';
    return show(
      env,
      session,
      "Your Plops",
      `${head("Your Plops", email, token, '<a class="btn secondary" href="/dashboard/export">Export all</a>')}
${notice(saved ? "kept" : url.searchParams.get("note"))}
${planCard(plan, prices, token)}
${list}`,
    );
  } catch (err) {
    // The name of an error can hold no link, no title and no file name.
    console.error("Dashboard failed:", (err as Error).name);
    await fromBrowser(env, req, {
      event: "dashboard",
      ok: false,
      account,
      ms: Date.now() - began,
    });
    return show(
      env,
      session,
      "Your Plops did not load",
      message(
        "Your Plops did not load.",
        "Your Plops are safe. The list did not load this time.",
        '<a class="btn primary" href="/dashboard">Try again</a>',
      ),
      503,
    );
  }
}

/**
 * The form that sets or changes the password of a Plop, and the disclosure
 * that removes it. The form is on the page of a Plop that does not expire.
 */
const passwordForm = (row: Version, at: string, token: string) => {
  const hours = unlockLife / 3600000;
  return `<section id="password"><h2>Password</h2><p class="muted">${
    row.lock
      ? `Each reader enters this password once in each browser, and stays unlocked for ${hours} hours. A new password ends every unlock. Your export never has the password.`
      : `Anyone with the link can read this Plop. With a password, a reader enters it once in each browser and stays unlocked for ${hours} hours.`
  }</p><form method="post" action="${at}/lock"><input type="hidden" name="csrf" value="${token}"><div class="pass"><label>New password<input type="password" name="password" autocomplete="new-password" required minlength="8" maxlength="200"></label><label>Repeat the password<input type="password" name="again" autocomplete="new-password" required minlength="8" maxlength="200"></label><button class="secondary">${row.lock ? "Change password" : "Set password"}</button></div></form>${
    row.lock
      ? `<div class="acts start">${ask(token, at + "/open", "Remove password", "Remove the password? Anyone with the link can read this Plop again.", "Remove the password")}</div>`
      : ""
  }</section>`;
};

/**
 * The page of one Plop: its actions, its password, its versions and its
 * update keys. An old version can be removed. An update key can be made and
 * revoked.
 */
async function manage(
  env: Env,
  req: Request,
  url: URL,
  session: Session,
  email: string | undefined,
  id: string,
) {
  const account = session.acct;
  const row = await own(env, req, id, account);
  if (!row) return missing();
  const token = await csrf(accounts(env)!, session.sid);
  const at = `/dashboard/plops/${id}`;
  const { results } = await env.DB.prepare(
    "SELECT version,title,committed,manifest FROM plop_versions WHERE id=? ORDER BY version DESC",
  )
    .bind(id)
    .all<Rev>();
  const shown: Shown = { ...row, kept: results.length, total: 1 };
  const cap = row.permanent ? proLimits.versions : limits.versions;
  await fromBrowser(env, req, {
    event: "dashboard",
    code: "plop",
    account,
    plop: id,
  });
  const versions = results
    .map((v, i) => {
      const files = JSON.parse(v.manifest) as Asset[];
      return `<li class="plop"><div><h3>Version ${v.version}</h3><p class="meta"><span>${i ? moment(v.committed) : "Current"}</span><span>${sizeOf(files.reduce((n, f) => n + f.size, 0))}</span><span>${files.length} file${files.length === 1 ? "" : "s"}</span></p></div>${
        i
          ? `<div class="acts">${ask(token, `${at}/versions/${v.version}/remove`, "Remove", `Remove version ${v.version} for good? Files that only this version uses go with it. Download the Plop first if you want a copy.`, `Remove version ${v.version}`)}</div>`
          : ""
      }</li>`;
    })
    .join("");
  const keys = keysOf(row)
    .map(
      (k) =>
        `<li class="plop"><div><h3>Update key</h3><p class="meta"><span>Made ${moment(k.at)}</span></p></div><div class="acts">${ask(token, at + "/revoke", "Revoke", "Revoke this key? An agent that holds it cannot update this Plop anymore.", "Revoke the key", `<input type="hidden" name="key" value="${escape(k.id)}">`)}</div></li>`,
    )
    .join("");
  return show(
    env,
    session,
    row.title,
    `${head(escape(row.title), email, token, '<a class="btn secondary" href="/dashboard">All your Plops</a>')}
${notice(url.searchParams.get("note"))}
<div class="plan"><div><p class="meta">${facts(env, shown)}</p>${row.hold !== null ? "<p><b>Payment pending.</b> The Plop waits for its payment. Nothing is deleted until the payment ends.</p>" : ""}</div>${actions(env, shown, token, at, false)}</div>
${row.permanent ? passwordForm(row, at, token) : ""}
<section><h2>Versions</h2><p class="muted">This Plop keeps ${results.length} of ${cap} versions.${results.length >= cap ? " It is full: download it, then remove an old version to make room for a new one." : ""} A removed version is gone for good. Files that another version uses stay.</p><ul class="plops">${versions}</ul></section>
<section><h2>Update keys</h2><p class="muted">An update key lets an agent update, extend, check and export this Plop from any machine. A key cannot delete the Plop. Give it to one agent only, and revoke it when that agent no longer needs it.</p><form method="post" action="${at}/keys"><input type="hidden" name="csrf" value="${token}"><button class="secondary">Make update key</button></form>${keys ? `<ul class="plops">${keys}</ul>` : ""}</section>`,
  );
}

/**
 * The Plop `id` with its newest version, when `owner` owns it and it is
 * live. A Plop of another account gives null, as a Plop that does not
 * exist does. Each one is an event of a rejected access.
 */
async function own(env: Env, req: Request, id: string, owner: string) {
  const row = await env.DB.prepare(
    "SELECT * FROM plops JOIN plop_versions USING(id) WHERE id=? AND owner=? AND (plops.permanent=1 OR plops.expires>?) ORDER BY version DESC LIMIT 1",
  )
    .bind(id, owner, Date.now())
    .first<Version>();
  if (!row)
    await fromBrowser(env, req, {
      event: "access",
      ok: false,
      code: "not_owner",
      account: owner,
    });
  return row;
}

/**
 * Sets, changes or removes the password of a Plop of the account that does
 * not expire. The plan plays no role: the password stays with its link when
 * a plan ends, like export and delete. A new password makes a new salted
 * hash, and it ends every unlock. `open` removes the password.
 */
async function locking(
  env: Env,
  req: Request,
  session: Session,
  row: Version,
  act: "lock" | "open",
  data: Record<string, string>,
) {
  const account = session.acct;
  const id = row.id;
  const back = async (word: string) =>
    go(env, `${env.APP_ORIGIN}/dashboard/plops/${id}?note=${word}#password`, [
      await fresh(env, session),
    ]);
  const event = (ok: boolean, code: string) =>
    fromBrowser(env, req, { event: "lock", ok, code, account, plop: id });
  // A Plop that expires has no password. A Plop without one has none to
  // remove.
  if (!row.permanent || (act === "open" && !row.lock)) return missing();
  let lock: string | null = null;
  if (act === "lock") {
    const password = clean(data.password ?? "");
    if (password.length < 8 || password.length > 200) {
      await event(false, "short");
      return back("pass_short");
    }
    if (password !== clean(data.again ?? "")) {
      await event(false, "match");
      return back("pass_match");
    }
    lock = await lockOf(password);
  }
  // The page that sent the form saw the password that it replaces. If that
  // changed since, nothing is written.
  const sql =
    act === "open"
      ? "UPDATE plops SET lock=NULL WHERE id=? AND owner=? AND lock IS ?"
      : "UPDATE plops SET lock=? WHERE id=? AND owner=? AND lock IS ?";
  const args =
    act === "open" ? [id, account, row.lock] : [lock, id, account, row.lock];
  const changed = (
    await env.DB.prepare(sql)
      .bind(...args)
      .run()
  ).meta.changes;
  const code = act === "open" ? "remove" : row.lock ? "change" : "set";
  await event(changed === 1, changed === 1 ? code : "conflict");
  if (changed !== 1) return back("unchanged");
  // Each open viewer loads its page again: a new password asks for it, and
  // no password shows the Plop.
  await endViews(env, id);
  return back(act === "open" ? "opened" : row.lock ? "changed" : "password");
}

/**
 * The page after an action on a Plop of the account. `delete` needs a
 * confirmation, which the form of the dashboard gave. `keys` makes an
 * update key, and shows it one time. `revoke` ends the key that `key` names.
 * `lock` and `open` are the password, which `locking` handles. `keep` makes
 * a temporary Plop permanent for an account with Pro.
 */
async function change(
  env: Env,
  req: Request,
  session: Session,
  email: string | undefined,
  id: string,
  act: "delete" | "keep" | "keys" | "revoke" | "lock" | "open",
  data: Record<string, string>,
) {
  const account = session.acct;
  const row = await own(env, req, id, account);
  if (!row) return missing();
  const at = env.APP_ORIGIN + "/dashboard/plops/" + id;
  if (act === "lock" || act === "open")
    return locking(env, req, session, row, act, data);
  if (act === "keep") {
    const { state } = (await coverage(env, account)).plan;
    const ok = state === "active" && (await persist(env, row));
    await fromBrowser(env, req, {
      event: "keep",
      ok,
      code: ok ? "pro" : state === "active" ? "failed" : "no_plan",
      account,
      plop: id,
      plan: state,
    });
    const word = ok
      ? "permanent"
      : state === "free" || state === "pending"
        ? "upgrade"
        : state === "active"
          ? "unchanged"
          : "down";
    return go(env, `${at}?note=${word}`, [await fresh(env, session)]);
  }
  if (act === "keys") {
    const key = await grant(env, id);
    await fromBrowser(env, req, {
      event: "grant",
      ok: !!key,
      code: key ? "make" : "failed",
      account,
      plop: id,
    });
    if (!key)
      return go(env, at + "?note=unchanged", [await fresh(env, session)]);
    // The key is in this answer only. No table stores it.
    return show(
      env,
      session,
      "Update key made",
      `${head("Update key made", email, await csrf(accounts(env)!, session.sid))}
<div class="notice"><p>Copy the key now. Ploplet does not show it again.</p><p class="key"><code>${key}</code><button type="button" data-copy="${key}">Copy</button></p></div>
<p class="muted" style="margin-top:18px;max-width:64ch">The key lets an agent update, extend, check and export <b>${escape(row.title)}</b>. It cannot delete the Plop. <a href="${at}">Revoke the key</a> when that agent no longer needs it.</p>
<p class="row" style="margin-top:28px"><a class="btn primary" href="${at}">Done</a></p>`,
    );
  }
  if (act === "revoke") {
    // The list of keys did not change since the page read it. If it did,
    // the form of that page is old, and nothing is removed.
    const spot = keysOf(row).findIndex((k) => k.id === data.key);
    const cut =
      spot >= 0 &&
      (
        await env.DB.prepare(
          "UPDATE plops SET grants=json_remove(grants,?) WHERE id=? AND owner=? AND grants=?",
        )
          .bind(`$[${spot}]`, id, account, row.grants)
          .run()
      ).meta.changes === 1;
    await fromBrowser(env, req, {
      event: "grant",
      ok: cut,
      code: cut ? "revoke" : "failed",
      account,
      plop: id,
    });
    return go(env, at + (cut ? "?note=key" : "?note=unchanged"), [
      await fresh(env, session),
    ]);
  }
  // The account that started a checkout owns the Plop until it ends.
  if (row.hold !== null)
    return go(env, env.APP_ORIGIN + "/dashboard?note=waiting", [
      await fresh(env, session),
    ]);
  const res = await discard(env, row);
  if (!res.ok) return res;
  await track(env, req, "delete", id);
  return go(env, env.APP_ORIGIN + "/dashboard?note=deleted", [
    await fresh(env, session),
  ]);
}

/**
 * Removes an old version of a Plop of the account, with the files that
 * only that version used. The cleanup job deletes those files. It reads
 * the versions again before it does, so a publish that runs now and uses
 * one of those files keeps it.
 */
async function cut(
  env: Env,
  req: Request,
  session: Session,
  id: string,
  version: number,
) {
  const account = session.acct;
  if (!(await own(env, req, id, account))) return missing();
  const under = "version<(SELECT MAX(version) FROM plop_versions WHERE id=?)";
  const old = await env.DB.prepare(
    `SELECT manifest FROM plop_versions WHERE id=? AND version=? AND ${under}`,
  )
    .bind(id, version, id)
    .first<{ manifest: string }>();
  // The current version stays, and so does a version that is not there.
  if (!old) return missing();
  await env.DB.batch([
    // The guard repeats here: no concurrent change makes this the only version.
    env.DB.prepare(
      `DELETE FROM plop_versions WHERE id=? AND version=? AND ${under}`,
    ).bind(id, version, id),
    // A row that ended stands in for each file that no version keeps. The
    // cleanup job treats it as an abandoned upload.
    env.DB.prepare(
      `INSERT INTO uploads (token_hash,id,digest,size,expires)
       SELECT 'trim:'||?1||':'||json_extract(old.value,'$.digest'),?1,
         json_extract(old.value,'$.digest'),json_extract(old.value,'$.size'),0
       FROM json_each(?2) AS old
       WHERE NOT EXISTS (SELECT 1 FROM plop_versions v, json_each(v.manifest) AS f
                         WHERE v.id=?1 AND json_extract(f.value,'$.digest')=json_extract(old.value,'$.digest'))
       ON CONFLICT(token_hash) DO UPDATE SET expires=0`,
    ).bind(id, old.manifest),
  ]);
  await fromBrowser(env, req, {
    event: "version",
    code: "remove",
    account,
    plop: id,
  });
  return go(env, env.APP_ORIGIN + `/dashboard/plops/${id}?note=version`, [
    await fresh(env, session),
  ]);
}

/**
 * Starts a checkout, opens the customer portal, ends or restores the
 * renewal, or reads the plan again. The account Worker makes each change
 * and reads the payment provider. A failure changes nothing, and the
 * dashboard says so.
 */
async function billing(
  env: Env,
  req: Request,
  session: Session,
  act: string,
  data: Record<string, string>,
) {
  const a = accounts(env)!;
  const account = session.acct;
  const back = async (word: string) =>
    go(env, env.APP_ORIGIN + "/dashboard" + (word ? "?note=" + word : ""), [
      await fresh(env, session),
    ]);
  const code = (res: { ok: false; status: number; code: string }) =>
    res.status < 500
      ? "unchanged"
      : res.code === "unavailable"
        ? "down"
        : "provider";
  const { plan, prices } = await coverage(env, account, act === "check");
  if (act === "check") {
    // This is also the way back after a payment that did not save its Plop.
    return back((await settle(env, account, plan.state)) ? "kept" : "");
  }
  if (act === "checkout") {
    // The account Worker finds the price that the form names. Any other
    // value is a request with no price.
    const offer = prices.some((o) => o.price === data.price) ? data.price : "";
    const res = await call<{ url: string }>(a, "checkout", {
      session: session.sid,
      price: offer,
    });
    // An open checkout gives its link again. The provider has a safe address.
    const url = (res.ok ? res.value.url : res.url) ?? "";
    const target = typeof url === "string" && url.startsWith("https://");
    await fromBrowser(env, req, {
      event: "checkout",
      ok: target,
      code: res.ok ? undefined : res.code,
      account,
      plan: plan.state,
    });
    if (target) return onward(env, session, url);
    // The plan became active since the page read it. Nothing is to pay.
    return back(
      res.ok || res.code === "already_active"
        ? ""
        : res.status >= 500
          ? code(res)
          : "checkout",
    );
  }
  const res = await call<{ url: string }>(a, act, { session: session.sid });
  await fromBrowser(env, req, {
    event: act,
    ok: res.ok,
    code: res.ok ? undefined : res.code,
    account,
    plan: plan.state,
  });
  if (!res.ok) return back(code(res));
  if (act === "portal") {
    const url = res.value.url;
    return typeof url === "string" && url.startsWith("https://")
      ? onward(env, session, url, "Continue to Polar")
      : back("provider");
  }
  return back(act === "cancel" ? "cancelled" : "resumed");
}

/**
 * The pages of the dashboard. Null when the address is not one of them.
 * Each page needs a signed-in browser, and each form needs a live answer
 * from the account Worker. Every request about a Plop checks that the
 * signed-in account owns it.
 */
export async function handle(
  req: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  const { pathname: path } = url;
  const post = req.method === "POST";
  const page = !post && path.match(single);
  const part = post && path.match(alter);
  const old = post && path.match(older);
  const pay = post && path.match(paying);
  const one = !post && path.match(taken);
  const all = !post && path === "/dashboard/export";
  const list = !post && path === "/dashboard";
  if (!page && !part && !old && !pay && !one && !all && !list) return null;
  // Without the account Worker, each address of an account is unknown.
  if (!accounts(env)) return missing();
  const state = await viewer(env, req, post);
  if (state.state === "out")
    return go(
      env,
      `${env.APP_ORIGIN}/login?next=${encodeURIComponent(post ? "/dashboard" : path)}`,
      [],
    );
  if (state.state !== "live") return paused(env);
  // A page shows the address of the account that the session cookie keeps.
  const { session } = state;
  const email = state.email ?? session.mail;
  const data: Record<string, string> | null = post
    ? await form(env, req, session)
    : {};
  // A form of another site, or without the token of the session, gets nothing.
  if (!data) return missing();
  const note = (m: Mark) => fromBrowser(env, req, m);
  if (one || all) {
    // The export needs no answer about the plan: an account exports for free.
    const ip = req.headers.get("CF-Connecting-IP") ?? "local";
    const res = await (one
      ? exportOwned(env, ip, one[1], session.acct, note)
      : exportAll(
          env,
          ip,
          session.acct,
          {
            id: session.acct,
            plan: (await coverage(env, session.acct)).plan,
          },
          note,
        ));
    if (res.ok) res.headers.append("Set-Cookie", await fresh(env, session));
    return res;
  }
  if (part)
    return change(
      env,
      req,
      session,
      email,
      part[1],
      part[2] as "delete" | "keep" | "keys" | "revoke" | "lock" | "open",
      data,
    );
  if (old) return cut(env, req, session, old[1], Number(old[2]));
  if (pay) return billing(env, req, session, pay[1], data);
  return page
    ? manage(env, req, url, session, email, page[1])
    : home(env, req, url, session, email);
}
