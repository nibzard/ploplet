// ABOUTME: Records usage events in Workers Analytics Engine, which keeps
// ABOUTME: them for three months. `npm run stats` reads them.
import { waitUntil } from "cloudflare:workers";
import { hmac, network } from "./core/auth";
import type { Env } from "./index";

export type Event = "create" | "update" | "extend" | "delete" | "view";
/** `open`: a file opened in the browser. `prompt`: a copied prompt. */
export const pageEvents = ["open", "prompt"] as const;
export type PageEvent = (typeof pageEvents)[number];

/**
 * Records one event. An event holds no address, link, title or file name.
 * A publisher and a Plop are keyed hashes. A view has no reader, and its
 * `publisher` is empty. A failure here never fails the request.
 */
export async function track(env: Env, req: Request, event: Event, id: string) {
  if (!env.METRICS) return;
  try {
    const key = async (value: string) =>
      (await hmac(env.PLOPLET_SECRET, "metrics:" + value)).slice(0, 32);
    const plop = await key("plop:" + id);
    const ip = req.headers.get("CF-Connecting-IP") ?? "local";
    const publisher =
      event === "view" ? "" : await key("publisher:" + network(ip));
    env.METRICS.writeDataPoint({
      indexes: [publisher || plop],
      blobs: [event, publisher, plop, event === "view" ? "" : channel(req)],
    });
  } catch (err) {
    console.error("Metrics failed:", err);
  }
}

/**
 * Adds one to the total of browser views of a Plop. It runs after the
 * response, so a slow or failed write never delays or breaks the page.
 */
export function countView(env: Env, id: string) {
  waitUntil(
    env.DB.prepare("UPDATE plops SET views=views+1 WHERE id=?")
      .bind(id)
      .run()
      .catch((err) => console.error("View count failed:", err)),
  );
}

/** Counts an action on a use case page. It names only the page. */
export function count(env: Env, event: PageEvent, page: string) {
  try {
    env.METRICS?.writeDataPoint({
      indexes: [page],
      blobs: [event, "", "", page],
    });
  } catch (err) {
    console.error("Metrics failed:", err);
  }
}

/**
 * The command line sends the default `node` agent of Node.js. A browser
 * sends the origin of the page, and only the pages of this site may publish.
 */
function channel(req: Request) {
  if (new URL(req.url).pathname === "/mcp") return "mcp";
  if (req.headers.has("Origin")) return "web";
  return /^(?:node$|ploplet\/)/.test(req.headers.get("User-Agent") ?? "")
    ? "cli"
    : "http";
}
