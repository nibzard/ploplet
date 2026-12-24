// ABOUTME: Records usage events in Workers Analytics Engine, which keeps
// ABOUTME: them for three months. `npm run stats` reads them.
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
 * Records one event of an account, a payment, a keep, an export or a
 * lock. Each field is a group to count by. The dataset holds a keyed
 * pseudonym of an account and of a Plop, never their identifiers. `req`
 * is null for the cleanup job. A failure here never fails the request.
 */
export async function mark(env: Env, req: Request | null, m: Mark) {
  if (!env.METRICS) return;
  try {
    const ray = req?.headers.get("CF-Ray")?.split("-")[0];
    env.METRICS.writeDataPoint({
      // A random name of one request links the events of that request.
      indexes: [
        ray && /^[0-9a-f]{16}$/.test(ray)
          ? ray
          : crypto.randomUUID().replaceAll("-", "").slice(0, 16),
      ],
      blobs: [
        m.event,
        m.ok === false ? "no" : "ok",
        m.code ?? "",
        m.plan ?? "",
        m.account ? await pseudonym(env, "account", m.account) : "",
        m.plop ? await pseudonym(env, "plop", m.plop) : "",
        m.channel ?? (req ? channel(req) : "job"),
      ],
      doubles: [m.ms ?? -1],
    });
  } catch (err) {
    console.error("Metrics failed:", err);
  }
}

/** An event that `mark` records, with its outcome. */
export type Mark = {
  /** The stage and the act, such as `signin`, `claim`, `keep` or `export`. */
  event: string;
  /** False when the event did not reach its goal. */
  ok?: boolean;
  /** A stable code: the way of a success, or the error of a failure. */
  code?: string;
  /** `free` or `pro`. */
  plan?: string;
  /** The identifier of an account. */
  account?: string;
  /** The identifier of a Plop. */
  plop?: string;
  channel?: string;
  /** The duration in milliseconds. */
  ms?: number;
};

/** A keyed hash of an identifier, which counts a returning account or Plop. */
const pseudonym = async (env: Env, kind: string, id: string) =>
  (await hmac(env.PLOPLET_SECRET, `metrics:${kind}:${id}`)).slice(0, 32);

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
