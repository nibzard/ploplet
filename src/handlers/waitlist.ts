import type { Env } from "../index";
import { error, noStoreJson } from "../core/ax";
import { hmac, matches } from "../core/auth";
import { counted, limited, uncount } from "./publish";

// The email names the plan, so the person recognizes the request.
export const plans = new Map([
  ["pro_annual", "Ploplet Pro"],
  ["pro_monthly", "Ploplet Pro"],
  ["single_keep", "Ploplet Single Keep"],
]);
const day = 86400000;
const confirmDays = 7;
const closed = () =>
  error(503, "unavailable", "Signups are not available now.", "Try again later.");

const resend = (env: Env, path: string, body: object) =>
  fetch("https://api.resend.com" + path, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

/**
 * The confirmation email. An inbox shows the subject and the first line, so
 * both say what to do and why. It has no price and one link to act on, because
 * offers and extra links make a message look like an advertisement.
 */
const message = (plan: string, link: string, origin: string) => ({
  subject: `Confirm your email to reserve ${plan}`,
  text: `You asked to reserve a spot for ${plan}. One click is left.

Open this link to confirm your email:

${link}

It's free to reserve, and we don't ask for a card. We'll email you when ${plan} is ready, and you can decide then.

The link works for ${confirmDays} days. Questions? Just reply to this email.

Didn't ask for this? Ignore this email. We won't keep your address.

Ploplet
Share a file from your agent with a single link.
${origin}
`,
});
const sign = (env: Env, payload: string) =>
  hmac(env.PLOPLET_SECRET, "waitlist-confirm:" + payload);

/**
 * Sends a confirmation link. It stores no address, because anyone can type
 * the address of another person. The signed link holds the address and the
 * plan.
 */
export async function waitlist(
  env: Env,
  ip: string,
  input: Record<string, unknown>,
) {
  const email =
    typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const plan =
    typeof input.plan === "string" && plans.has(input.plan)
      ? input.plan
      : "single_keep";
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return error(400, "invalid_email", "Enter a valid email address.");
  if (!env.RESEND_API_KEY || !env.RESEND_FROM) return closed();
  if (await limited(env, ip, "waitlist", 10))
    return error(429, "limited", "Too many requests.", "Try again next hour.");
  const accepted = noStoreJson({ ok: true, plan });
  // One address (including dot and +suffix variants) gets at most two messages
  // a day, whoever asks. The answer stays the same, so it does not tell who signed up.
  const [local, domain] = email.split("@");
  const mailKey =
    "waitlist-mail:" + local.split("+")[0].replaceAll(".", "") + "@" + domain;
  if (await counted(env, mailKey, 2, day)) return accepted;
  const payload = btoa(
    encodeURIComponent(
      JSON.stringify([email, plan, Date.now() + confirmDays * day]),
    ),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  // The token is in the fragment, so no request or log holds it.
  const link = `${env.APP_ORIGIN}/waitlist#${payload}.${await sign(env, payload)}`;
  const sent = await resend(env, "/emails", {
    from: env.RESEND_FROM,
    to: [email],
    ...message(plans.get(plan)!, link, env.APP_ORIGIN),
  }).catch(() => undefined);
  if (!sent?.ok) {
    await uncount(env, mailKey, day);
    console.error("Resend confirmation failed:", sent?.status);
    return error(
      502,
      "email_failed",
      "We could not send the confirmation email.",
      "Try again later.",
    );
  }
  return accepted;
}

/** Stores an address after its owner confirms it. */
export async function confirm(
  env: Env,
  ip: string,
  input: Record<string, unknown>,
) {
  if (await limited(env, ip, "waitlist-confirm", 30))
    return error(429, "limited", "Too many requests.", "Try again next hour.");
  const [payload, mac] = String(input.token ?? "").split(".");
  const [email, plan, expires] =
    /^[a-f0-9]{64}$/.test(mac ?? "") &&
    matches(mac, await sign(env, payload))
      ? (JSON.parse(
          decodeURIComponent(
            atob(payload.replaceAll("-", "+").replaceAll("_", "/")),
          ),
        ) as [string, string, number])
      : ["", "", 0];
  if (expires <= Date.now())
    return error(
      400,
      "invalid_token",
      "This link is not valid or has expired.",
      "Sign up again to get a new link.",
    );
  await env.DB.prepare(
    "INSERT INTO waitlist(email,plan,created) VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET plan=excluded.plan",
  )
    .bind(email, plan, Date.now())
    .run();
  if (env.RESEND_API_KEY && env.RESEND_SEGMENT_ID) {
    // The request sets no `unsubscribed` field, so it does not ask Resend to
    // subscribe a person again after an opt-out.
    const synced = await resend(
      env,
      `/audiences/${encodeURIComponent(env.RESEND_SEGMENT_ID)}/contacts`,
      { email },
    ).catch(() => undefined);
    if (!synced?.ok)
      console.error("Resend waitlist sync failed:", synced?.status);
  }
  return noStoreJson({ ok: true, plan });
}

/**
 * The page that the email opens. It confirms by itself, so one click is
 * enough. The script sends the token, so a mail scanner that only fetches the
 * link confirms nothing. A scanner that runs scripts can confirm.
 */
export const confirmPage = {
  body: `<section class="wrap lost" role="status" aria-live="polite"><div><h1 id="wl-title">Inking the stamp…</h1><p id="wl-text" class="lede">Hold still. We’re confirming your spot.</p><noscript><p>Turn on JavaScript, then reload this page to confirm.</p></noscript><p id="wl-tip" class="muted" style="margin-top:20px" hidden>One favor: if our email landed in spam, mark it “Not spam”. The next one is the good one.</p><div class="row"><button type="button" id="wl-retry" class="btn primary" hidden>Try again</button><a id="wl-again" class="btn primary" href="/#waitlist" hidden>Get a new link</a><a id="wl-home" class="btn secondary" href="/" hidden>Make a Plop while you wait</a></div></div><figure class="lost-art" aria-hidden="true"><img id="wl-art" src="/assets/plop-stamp.webp" alt="" width="480" height="480"></figure></section>`,
  script: `
const el=id=>document.getElementById('wl-'+id);
const show=(title,text)=>{el('title').textContent=title;el('text').textContent=text};
const join=async()=>{
  el('retry').hidden=true;
  show('Inking the stamp…','Hold still. We’re confirming your spot.');
  try{
    const res=await fetch('/v1/waitlist/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:location.hash.slice(1)})});
    if(res.ok){
      show('You’re in. Act natural.','Your spot on the waitlist is stamped and official. Plop is guarding it with every drop of ink. We’ll email you the moment your plan is ready.');
      el('tip').hidden=el('home').hidden=false;
      return;
    }
    el('art').src='/assets/plop-sad.webp';
    if(res.status===400){
      show('This stamp has dried out.','The link has expired or was copied only in part. A fresh one takes ten seconds.');
      el('again').hidden=false;
      return;
    }
    throw 0;
  }catch{
    show('The stamp slipped.','We could not confirm your spot. Wait a moment, then try again.');
    el('retry').hidden=false;
  }
};
el('retry').onclick=join;
addEventListener('hashchange',join);
join();
`,
};
