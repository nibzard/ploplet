// ABOUTME: Moves an anonymous Plop to an account: the claim link that the
// ABOUTME: command line starts, its payment hold, and the update keys.
import { call, csrf } from "../core/account";
import { hash, hmac } from "../core/auth";
import { limits, missing, noStoreJson } from "../core/ax";
import { escape } from "../core/ui";
import type { Env } from "../index";
import { mark, type Mark } from "../metrics";
import {
  accounts,
  coverage,
  day,
  form,
  fresh,
  go,
  head,
  message,
  offline,
  onward,
  paid,
  price,
  show,
  viewer,
  type State,
} from "./account";
import {
  expiresAt,
  limited,
  owned,
  rateLimited,
  read,
  persist,
  type Version,
} from "./publish";

// A claim link works for this time. A newer link ends the older one.
const linkLife = 30 * 60000;
// A checkout at Polar ends after 24 hours. A Plop lives this long from the
// start of its hold, so that a payment at the end of its checkout still
// finds it. A second checkout in the same hold does not extend the Plop.
export const holdLife = 26 * 3600000;
// Cleanup leaves a held Plop alone this long, also after it expired. A
// payment that Polar confirms late still finds its Plop.
const fenceLife = 7 * 86400000;
// The cleanup job reads the plan of an owner this long before a Plop
// expires. The job runs every 10 minutes, so it gets two tries.
const aheadLife = 20 * 60000;
const link = /^[A-Za-z0-9_-]{22}$/;
const random = (size: number) => {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};
/** The live Plop of a claim link that did not end. */
const byClaim = (env: Env, code: string) =>
  env.DB.prepare(
    "SELECT * FROM plops JOIN plop_versions USING(id) WHERE id IN (SELECT id FROM plops WHERE claim=? AND claim_until>? AND expires>?) ORDER BY version DESC LIMIT 1",
  )
    .bind(code, Date.now(), Date.now())
    .first<Version>();

/**
 * Starts the claim of an anonymous Plop, or asks about a claim that
 * started. `id` and `write_token` give a claim link, which one account can
 * use once. The credential of an account keeps a Plop that it owns at once. `ticket` gives `waiting` until the account has Pro. Then it
 * gives the update key of the Plop one time.
 */
export async function claim(
  env: Env,
  ip: string,
  input: Record<string, unknown>,
  note: (m: Mark) => Promise<void>,
) {
  const { ticket } = input;
  if (ticket !== undefined) {
    if (typeof ticket !== "string" || !link.test(ticket)) return missing();
    if (await limited(env, ip, "poll", 1200))
      return rateLimited("Too many requests.");
    return poll(env, ticket, note);
  }
  // An account that is signed in at a command line owns its Plops already.
  if (String(input.write_token).startsWith("lwa_"))
    return own(env, input, note);
  const current = await owned(env, input);
  if (!current || current instanceof Response) return current ?? missing();
  if (current.permanent) return missing();
  if (await limited(env, ip, "claim", limits.creates_per_hour))
    return rateLimited("Claim limit reached.");
  const code = random(16);
  const until = Date.now() + linkLife;
  // A Plop that nobody owns gives a new link. So does a Plop that waits
  // for its payment, so that its account reaches the checkout again.
  const changed = await env.DB.prepare(
    // The end of a payment hold is later than the end of a link, and stays.
    "UPDATE plops SET claim=?, claim_until=MAX(COALESCE(claim_until,0),?) WHERE id=? AND permanent=0 AND (owner IS NULL OR hold IS NOT NULL)",
  )
    .bind(await hash(code), until, current.id)
    .run();
  if (!changed.meta.changes) return missing();
  await note({ event: "claim", plop: current.id });
  return noStoreJson({
    status: "open",
    id: current.id,
    url: env.APP_ORIGIN + "/claim/" + code,
    expires_at: new Date(until).toISOString(),
    plop_expires_at: expiresAt(current),
  });
}

/** Keeps a temporary Plop of the account that asks. It needs Pro. A repeat gives the same answer. */
async function own(
  env: Env,
  input: Record<string, unknown>,
  note: (m: Mark) => Promise<void>,
) {
  const row = await owned(env, input, "update");
  if (!row || row instanceof Response) return row ?? missing();
  if (!row.permanent) {
    const denied = await paid(
      env,
      row.owner!,
      "This Plop is temporary. A permanent Plop needs a Pro plan.",
      `Open ${env.APP_ORIGIN}/dashboard to see the plan of the account.`,
    );
    if (denied) return denied;
    if (!(await persist(env, row))) return missing();
    await note({
      event: "keep",
      code: "pro",
      account: row.owner!,
      plop: row.id,
      plan: "pro",
    });
  }
  return noStoreJson({
    status: "kept",
    id: row.id,
    url: env.APP_ORIGIN + "/" + row.slug,
    version: row.version,
    expires_at: null,
  });
}

/** Asks about a claim. The update key of a kept Plop comes here one time. */
async function poll(
  env: Env,
  ticket: string,
  note: (m: Mark) => Promise<void>,
) {
  const code = await hash(ticket);
  const row = await byClaim(env, code);
  // A link that nobody took gives `waiting`. So does a payment that waits.
  if (!row || !row.permanent || row.hold !== null)
    return row ? noStoreJson({ status: "waiting", id: row.id }) : missing();
  const key = await grant(env, row.id, code);
  if (!key) return missing();
  await note({ event: "grant", account: row.owner!, plop: row.id });
  return noStoreJson({
    status: "kept",
    id: row.id,
    url: env.APP_ORIGIN + "/" + row.slug,
    version: row.version,
    expires_at: null,
    key,
  });
}

/**
 * Adds an update key to a Plop that an account owns. `end` is the hash of
 * the claim link that this key ends. The text of the key comes back, and
 * no table stores it. Null when the Plop is not in that state.
 */
export async function grant(env: Env, id: string, end?: string) {
  const key = [...crypto.getRandomValues(new Uint8Array(8))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const add = "grants=json_insert(grants,'$[#]',json_object('id',?1,'at',?2))";
  const statement = end
    ? env.DB.prepare(
        `UPDATE plops SET ${add}, claim=NULL, claim_until=NULL WHERE id=?3 AND permanent=1 AND hold IS NULL AND claim=?4`,
      ).bind(key, Date.now(), id, end)
    : env.DB.prepare(
        `UPDATE plops SET ${add} WHERE id=?3 AND owner IS NOT NULL`,
      ).bind(key, Date.now(), id);
  if (!(await statement.run()).meta.changes) return null;
  return (
    "plp_k_" +
    key +
    "_" +
    (await hmac(env.PLOPLET_SECRET, "key:" + id + ":" + key))
  );
}

/**
 * Gives a Plop to an account while its payment waits. One account gets a
 * Plop once: a second account, or a Plop that expired meanwhile, changes
 * nothing. The expiry of the Plop does not move before its checkout
 * starts, so a checkout that fails to start gives the Plop back as it was.
 */
async function take(env: Env, id: string, account: string, code: string) {
  const now = Date.now();
  const taken = await env.DB.prepare(
    "UPDATE plops SET owner=?, hold=?, claim_until=? WHERE id=? AND owner IS NULL AND permanent=0 AND expires>? AND claim=? RETURNING id",
  )
    .bind(account, now, now + fenceLife, id, now, code)
    .first();
  return !!taken;
}

/** Lets a held Plop live until its checkout can end. An open viewer reads the new expiry. */
async function until(env: Env, id: string) {
  const row = await env.DB.prepare(
    "UPDATE plops SET expires=MAX(expires,hold+?) WHERE id=? AND hold IS NOT NULL AND expires>0 RETURNING expires",
  )
    .bind(holdLife, id)
    .first<{ expires: number }>();
  if (row) await env.ROOM.getByName(id).extend(row.expires);
}

/**
 * Ends the hold of a Plop of an account that has Pro. The Plop becomes
 * permanent, and its write token stops. From then on, only the account
 * and its update keys can change the Plop.
 */
export async function keep(env: Env, id: string, owner: string) {
  // A hash of a random value matches no token that anyone holds.
  await env.DB.prepare(
    // A hold cannot bring back a Plop that a takedown hid.
    "UPDATE plops SET permanent=1, hold=NULL, write_hash=? WHERE id=? AND owner=? AND hold IS NOT NULL AND expires>0",
  )
    .bind(await hash("replaced:" + crypto.randomUUID()), id, owner)
    .run();
  // An open viewer reads that the Plop does not expire.
  const row = await read(env, id);
  if (row) await env.ROOM.getByName(id).notify(row.version);
}

/**
 * Gives a Plop back to its anonymous creator. Its hold ends, and its
 * claim link with it. The Plop keeps the expiry of its checkout, which
 * ended with the hold, or its own later one.
 */
const release = (env: Env, id: string, owner: string, until: number) =>
  env.DB.prepare(
    "UPDATE plops SET owner=NULL, hold=NULL, claim=NULL, claim_until=NULL WHERE id=? AND owner=? AND hold IS NOT NULL AND hold<=?",
  )
    .bind(id, owner, until)
    .run();

/** Ends a hold that made no checkout. The claim link works again for a short time. */
const undo = (env: Env, id: string, owner: string) =>
  env.DB.prepare(
    "UPDATE plops SET owner=NULL, hold=NULL, claim_until=MIN(claim_until,?) WHERE id=? AND owner=? AND hold IS NOT NULL",
  )
    .bind(Date.now() + linkLife, id, owner)
    .run();

/**
 * Makes each temporary Plop of an account with Pro permanent, if it
 * expires after `since`. The result is the number of these Plops. A Plop
 * that a delete or a takedown hid has the expiry 0, and stays hidden.
 */
async function keepAll(env: Env, account: string, since: number) {
  try {
    const { results } = await env.DB.prepare(
      `UPDATE plops SET permanent=1 WHERE owner=? AND hold IS NULL AND permanent=0 AND expires>?
       RETURNING id,(SELECT MAX(version) FROM plop_versions v WHERE v.id=plops.id) AS version`,
    )
      .bind(account, since)
      .all<{ id: string; version: number }>();
    // An open viewer reads that its Plop does not expire. A viewer that
    // gets no message reads that at its next visit.
    await Promise.allSettled(
      results.map(({ id, version }) => env.ROOM.getByName(id).notify(version)),
    );
    for (const { id } of results)
      await mark(env, null, {
        event: "keep",
        code: "plan",
        account,
        plop: id,
        plan: "pro",
      });
    return results.length;
  } catch (err) {
    // The Plops stay temporary. The next look or the cleanup job tries again.
    console.error("Keep failed:", (err as Error).name);
    await mark(env, null, {
      event: "keep",
      ok: false,
      code: "save_failed",
      account,
    });
    return 0;
  }
}

/**
 * Applies the plan of an account to its Plops. An account with Pro keeps
 * every Plop, also one that waits for its payment. An account without a
 * plan that pays gives a held Plop back when its checkout can no longer be
 * paid. Any other plan changes nothing. The result is the number of Plops
 * that became permanent.
 */
export async function settle(
  env: Env,
  account: string,
  plan: State,
  since = Date.now(),
) {
  let kept = plan === "active" ? await keepAll(env, account, since) : 0;
  const held = await env.DB.prepare(
    "SELECT id, hold FROM plops WHERE owner=? AND hold IS NOT NULL LIMIT 50",
  )
    .bind(account)
    .all<{ id: string; hold: number }>();
  if (!held.results.length) return kept;
  // The plan is not known. Cleanup of an expired Plop waits, so that the
  // cleanup does not delete a Plop that was paid.
  if (plan !== "active" && plan !== "free") {
    await env.DB.prepare(
      "UPDATE plops SET claim_until=MAX(COALESCE(claim_until,0),?) WHERE owner=? AND hold IS NOT NULL AND expires<=?",
    )
      .bind(Date.now() + fenceLife, account, Date.now())
      .run();
    return kept;
  }
  for (const { id, hold } of held.results) {
    // A checkout at Polar ends after 24 hours. A younger hold can still be paid.
    if (plan === "free" && hold > Date.now() - holdLife) continue;
    const event = plan === "active" ? "keep" : "release";
    try {
      if (event === "keep") {
        await keep(env, id, account);
        kept++;
      } else await release(env, id, account, hold);
      await mark(env, null, {
        event,
        code: event === "keep" ? "paid" : "",
        account,
        plop: id,
        plan,
      });
    } catch (err) {
      // The Plop stays on hold, so a later run tries again.
      console.error("Hold did not end:", (err as Error).name);
      await mark(env, null, {
        event,
        ok: false,
        code: "save_failed",
        account,
        plop: id,
      });
    }
  }
  return kept;
}

/** Ends holds in the cleanup job. Each account that has a hold gets one call. */
export async function settleHolds(env: Env, deadline: number) {
  const owners = await env.DB.prepare(
    "SELECT DISTINCT owner FROM plops WHERE hold IS NOT NULL LIMIT 25",
  ).all<{ owner: string }>();
  for (const { owner } of owners.results) {
    if (Date.now() >= deadline) break;
    await settle(env, owner, (await coverage(env, owner)).plan.state);
  }
}

/**
 * Reads the plan of each account that has a temporary Plop at its end. An
 * account with Pro keeps its Plops, also one that expired while the plan
 * was not known. The result names the accounts without a plan. The cleanup
 * job deletes the expired Plops of these accounts only. The order is
 * random, so that no account always waits behind the same others.
 */
export async function settleEnding(env: Env, deadline: number) {
  const free: string[] = [];
  const owners = await env.DB.prepare(
    `SELECT owner FROM plops WHERE expires>0 AND expires<=? AND permanent=0 AND hold IS NULL AND owner IS NOT NULL
     GROUP BY owner ORDER BY RANDOM() LIMIT 100`,
  )
    .bind(Date.now() + aheadLife)
    .all<{ owner: string }>();
  for (const { owner } of owners.results) {
    if (Date.now() >= deadline) break;
    const { state } = (await coverage(env, owner)).plan;
    if (state === "active") await settle(env, owner, state, 0);
    else if (state === "free") free.push(owner);
  }
  return free;
}

/**
 * The page of a claim link. It shows the account, the Plop, its expiry
 * and the price. A form on it claims the Plop. A POST claims at once for
 * an account with Pro. For another account it starts a checkout, and the
 * Plop waits for the payment.
 */
export async function claimPage(
  env: Env,
  req: Request,
  url: URL,
): Promise<Response> {
  if (!accounts(env)) return missing();
  const ticket = url.pathname.slice("/claim/".length);
  if (!link.test(ticket)) return missing();
  const state = await viewer(env, req, true);
  if (state.state === "out")
    return go(
      env,
      `${env.APP_ORIGIN}/login?next=${encodeURIComponent(url.pathname)}`,
      [],
    );
  const live = state.state === "live" ? state.session : null;
  const tell = (h1: string, text: string, actions = "", status?: number) =>
    show(env, live, h1.replace(/\.$/, ""), message(h1, text, actions), status);
  if (state.state !== "live")
    return tell(
      offline,
      "Your Plops are safe. Try again in a few minutes.",
      "",
      503,
    );
  const { session, email } = state;
  const code = await hash(ticket);
  const row = await byClaim(env, code);
  const data = req.method === "POST" ? await form(env, req, session) : null;
  if (req.method === "POST" && !data) return missing();
  const account = session.acct;
  const open = '<a class="btn primary" href="/dashboard">Open your Plops</a>';
  const back = `<a class="btn primary" href="${url.pathname}">Try again</a>${open}`;
  const saved = env.APP_ORIGIN + "/dashboard?note=kept";
  if (!row)
    return tell(
      "This link does not work.",
      "It is old, it was used, or its Plop is gone. Ask the agent that published the Plop to start again.",
      open,
      404,
    );
  // This account holds the Plop: its payment waits, or it is confirmed.
  const held = row.owner === account;
  if (row.owner && !held)
    return tell(
      "This Plop is kept already.",
      "Another account keeps this Plop. A Plop belongs to one account.",
      open,
      409,
    );
  if (held && row.hold === null)
    return go(env, saved, [await fresh(env, session)]);
  const { plan, prices } = await coverage(env, account, true);
  if (plan.state === "unknown" || plan.state === "down")
    return tell(
      offline,
      "Try again in a few minutes. Nothing changed.",
      open,
      503,
    );
  const pro = plan.state === "active";
  const save = async () => {
    const done = {
      event: "keep",
      code: held ? "paid" : "pro",
      account,
      plop: row.id,
    };
    try {
      await keep(env, row.id, account);
      await mark(env, req, { ...done, plan: "pro" });
    } catch (err) {
      // The Plop stays on hold. The dashboard and the cleanup job try again.
      console.error("Keep failed:", (err as Error).name);
      await mark(env, req, { ...done, ok: false, code: "save_failed" });
      return tell(
        "The Plop is not saved yet.",
        "Your payment is safe. Open your Plops and choose <b>Check again</b>. The Plop waits for that.",
        open,
        500,
      );
    }
    return go(env, saved, [await fresh(env, session)]);
  };
  if (req.method === "POST") {
    // One account gets the Plop once. Its hold keeps the cleanup away.
    if (!held && !(await take(env, row.id, account, code)))
      return tell(
        "This Plop changed.",
        "It expired, or another account kept it. Nothing was paid.",
        open,
        409,
      );
    if (pro) return save();
    // The account Worker finds the price that the form names. Any other
    // value is a request with no price. The form of a held Plop names no
    // price: its open checkout has one in the plan, and without that the
    // first offer names it. The Worker refuses a price that is not on sale
    // before it looks for an open checkout.
    const named = prices.some((o) => o.price === data?.price)
      ? data!.price
      : "";
    const offer =
      named ||
      (held
        ? prices.some((o) => o.price === plan.price)
          ? plan.price!
          : (prices[0]?.price ?? "")
        : "");
    const res = await call<{ url: string }>(accounts(env)!, "checkout", {
      session: session.sid,
      price: offer,
    });
    // An open checkout gives its link again. The provider has a safe address.
    const url = (res.ok ? res.value.url : res.url) ?? "";
    const target = typeof url === "string" && url.startsWith("https://");
    await mark(env, req, {
      event: "checkout",
      ok: target,
      code: res.ok ? undefined : res.code,
      account,
      plop: row.id,
      plan: plan.state,
    });
    if (target) {
      // The Plop lives until its checkout can end.
      await until(env, row.id);
      return onward(env, session, url);
    }
    if (!res.ok && res.code === "already_active") return save();
    // The checkout did not start. A hold that this request made ends here.
    if (!held) await undo(env, row.id, account);
    return tell(
      "The payment did not start.",
      !res.ok && res.status >= 500
        ? "Paid checkout is not open now. Nothing was paid and nothing changed."
        : "Nothing was paid. Wait a moment, then try again.",
      back,
      503,
    );
  }
  const token = await csrf(accounts(env)!, session.sid);
  const formTag = `<form method="post" action="${url.pathname}"><input type="hidden" name="csrf" value="${token}">`;
  const choices = prices
    .map(
      (o, i) =>
        `<label class="choice"><input type="radio" name="price" value="${escape(o.price)}"${i ? "" : " checked"}>${escape(price(o))}</label>`,
    )
    .join("");
  const act = pro
    ? `${formTag}<button class="btn primary">Keep it</button></form>`
    : held
      ? `${formTag}<button class="btn primary">Finish payment</button></form>`
      : prices.length
        ? `${formTag}<div class="choices">${choices}</div><button class="btn primary">Continue to payment</button></form>`
        : "";
  const address = env.APP_ORIGIN.replace(/^https?:\/\//, "") + "/" + row.slug;
  const term = held
    ? pro
      ? "Your payment is confirmed. Keep the Plop now: it stays at this link, with every version."
      : "Your payment waits. Continue to the payment. The Plop is yours when the payment is confirmed."
    : pro
      ? "Your Pro plan keeps this Plop permanent now. It stays at this link, with every version. You can set a password on your dashboard."
      : prices.length
        ? "Pro keeps this link for the operating life of Ploplet, with every version. Cancel any time: kept links stay live, and you can always export, delete or protect them with a password. Updates need an active Pro plan."
        : 'Pro is not on sale now. <a href="/#pricing">Join the waitlist</a> to keep a link permanently.';
  return show(
    env,
    session,
    "Keep this Plop",
    `${head("Keep this Plop", email, token)}
<div class="plan"><div><h2 style="font-size:clamp(26px,3vw,34px)">${escape(row.title)}</h2><p style="margin-top:10px"><a href="/${row.slug}">${address}</a></p><p>${row.permanent ? "Does not expire." : `Expires ${day(row.expires)}.`} Version ${row.version}.</p></div>${act}</div>
<p class="muted" style="margin-top:18px;max-width:64ch">${term}</p>`,
  );
}
