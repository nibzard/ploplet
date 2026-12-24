// ABOUTME: Signs a browser in for the Worker tests, the way that the account
// ABOUTME: Worker sends it back: a proof cookie, a code, and a state.
import { SELF } from "cloudflare:test";
import { expect } from "vitest";
import { code } from "./account-fake";

export const root = "http://127.0.0.1:8787";

/** Starts a sign-in and returns the address of the account Worker and the proof cookie. */
export async function start(next = "/dashboard") {
  const res = await SELF.fetch(`${root}/login?next=${next}`, {
    redirect: "manual",
  });
  expect(res.status).toBe(303);
  const target = new URL(res.headers.get("Location")!);
  const cookie = res.headers.get("Set-Cookie")!.split(";")[0];
  return { target, cookie };
}

/** The request that the account Worker makes after a reader opens the mail link. */
export const callback = (a: string, state: string | null, cookie?: string) =>
  SELF.fetch(
    `${root}/auth/callback?code=${encodeURIComponent(code(a))}&state=${state}`,
    {
      headers: cookie ? { Cookie: cookie } : {},
      redirect: "manual",
    },
  );

/**
 * Reads the page that sends a browser on to the payment provider. A form of
 * Ploplet can not end there: the policy of a page limits its forms to this
 * site, and a browser applies that limit also to the redirect after a
 * form. The page goes on with a link, and its script goes on at once.
 * Gives the address of the payment provider.
 */
/** The provider address of a page that goes on. `title` is the title that the page names. */
export async function onward(res: Response, title = "Continue to the payment") {
  expect(res.status).toBe(200);
  expect(res.headers.get("Location")).toBeNull();
  const html = await res.text();
  expect(html).toContain(
    `<h1 style="font-size:clamp(32px,4vw,46px)">${title}</h1>`,
  );
  const at = html.match(
    /<a class="btn primary" href="([^"]+)">Continue<\/a>/,
  )?.[1];
  expect(html).toContain(`location.replace(${JSON.stringify(at)})`);
  return at!;
}

/** A browser that is signed in as the account `a`. Returns its session cookie. */
export async function signedIn(a: string) {
  const { target, cookie } = await start();
  const done = await callback(a, target.searchParams.get("state"), cookie);
  expect(done.status).toBe(303);
  return done.headers.getSetCookie()[0].split(";")[0];
}
