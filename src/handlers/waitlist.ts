import type { Env } from "../index";
import { error } from "../core/ax";
import { hmac, matches } from "../core/auth";
import { counted, limited } from "./publish";

const plans = new Set(["pro_annual", "pro_monthly", "single_keep"]);
const day = 86400000;
const confirmDays = 3;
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
      : "pro_annual";
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return error(400, "invalid_email", "Enter a valid email address.");
  if (!env.RESEND_API_KEY || !env.RESEND_FROM) return closed();
  if (await limited(env, ip, "waitlist", 10))
    return error(429, "limited", "Too many requests.", "Try again next hour.");
  const accepted = Response.json(
    { ok: true, plan },
    { headers: { "Cache-Control": "no-store" } },
  );
  // One address gets at most two messages a day, whoever asks. The answer
  // stays the same, so it does not tell who signed up.
  if (await counted(env, "waitlist-mail:" + email, 2, day)) return accepted;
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
    subject: "Confirm your Ploplet waitlist spot",
    text: `Open this link to confirm your spot on the Ploplet waitlist:\n\n${link}\n\nThe link works for ${confirmDays} days. If you did not ask for this, ignore this message. We keep your address only if you confirm.\n`,
  }).catch(() => undefined);
  if (!sent?.ok) {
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
  return Response.json(
    { ok: true, plan },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * The page that the email opens. Mail scanners open links, so the page
 * changes nothing until a person selects the button.
 */
export const confirmPage = {
  body: `<section class="wrap lost"><div><h1>Confirm your spot.</h1><p class="lede">Select the button to join the Ploplet waitlist.</p><div class="row"><button type="button" id="confirm" class="btn primary">Confirm my spot</button></div><p id="confirm-msg" class="meta" role="status" aria-live="polite"></p></div></section>`,
  script: `
const button=document.getElementById('confirm'),note=document.getElementById('confirm-msg');
button.onclick=async()=>{
  button.disabled=true;
  note.textContent='Confirming…';
  try{
    const res=await fetch('/v1/waitlist/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:location.hash.slice(1)})});
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(data.message||'Could not confirm your spot. Try again.');
    note.textContent='You are on the list. We will email you when Pro is ready.';
    button.hidden=true;
  }catch(err){note.textContent=err.message||'Could not confirm your spot. Try again.';button.disabled=false}
};
`,
};
