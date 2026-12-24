// ABOUTME: The pages of a signed-in browser: every Plop of the account with
// ABOUTME: its actions, the plan of the account, and the exports.
import type { Env } from "../index";
import { mark, type Mark } from "../metrics";
import { coverage, fresh, go, show, viewer } from "./account";
import { exportAll, exportOwned } from "./export";

/** The export of one Plop by the dashboard, and the export of all of them. */
const one = /^\/dashboard\/plops\/([0-9a-f-]{36})\/export$/;
const offline = "The account service does not answer now.";

/**
 * The pages of a signed-in browser. Null when the address is not one of
 * them. A browser that is not signed in signs in first. The export needs
 * no answer about the plan: an account exports its Plops for free.
 */
export async function handle(
  req: Request,
  env: Env,
  url: URL,
): Promise<Response | null> {
  const { pathname: path } = url;
  const mine =
    req.method === "GET" && (one.test(path) || path === "/dashboard/export");
  if (!mine) return null;
  const state = await viewer(env, req);
  if (state.state === "out")
    return go(
      env,
      `${env.APP_ORIGIN}/login?next=${encodeURIComponent(path)}`,
      [],
    );
  if (state.state !== "live")
    return show(
      env,
      null,
      offline,
      `<h1>${offline}</h1><p class="lede">Your Plops are safe. Try again in a few minutes.</p>`,
      503,
    );
  const { session } = state;
  const id = path.match(one)?.[1];
  const ip = req.headers.get("CF-Connecting-IP") ?? "local";
  const res = await (id
    ? exportOwned(env, ip, id, session.acct, (m: Mark) => mark(env, req, m))
    : exportAll(
        env,
        ip,
        session.acct,
        {
          id: session.acct,
          plan: (await coverage(env, session.acct)).plan,
        },
        (m: Mark) => mark(env, req, m),
      ));
  if (res.ok) res.headers.append("Set-Cookie", await fresh(env, session));
  return res;
}
