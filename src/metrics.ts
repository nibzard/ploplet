// ABOUTME: Records usage events in Workers Analytics Engine, which keeps
// ABOUTME: them for three months. `npm run stats` reads them.
import { hmac, network } from "./core/auth";
import type { Env } from "./index";

export type Event = "create" | "update" | "extend" | "delete" | "view";
/**
 * `open`: a file opened in the browser. `prompt`: a copied prompt. `plan`:
 * a plan selected on the price list. `pricing`: a visit to the price list
 * from an open Plop.
 */
export type PageEvent = "open" | "prompt" | "plan" | "pricing";
/** What a publish stored. */
export type Stored = { bytes: number; version: number; pro: boolean };

/** The size of a version as a range, so that an event names no exact size. */
const range = (bytes: number) =>
  bytes <= 30720
    ? "30 KiB"
    : bytes <= 1048576
      ? "1 MiB"
      : bytes <= 20 * 1048576
        ? "20 MiB"
        : "100 MiB";

/**
 * Records one event. An event holds no address, link, title or file name.
 * A publisher and a Plop are keyed hashes. A view has no reader, and its
 * `publisher` is empty. `stored` describes a create or an update, and `ms`
 * is the duration. A failure here never fails the request.
 */
export async function track(
  env: Env,
  req: Request,
  event: Event,
  id: string,
  ms = -1,
  stored?: Stored,
) {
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
      blobs: [
        event,
        publisher,
        plop,
        event === "view" ? "" : channel(req),
        stored ? (stored.pro ? "pro" : "free") : "",
        stored ? range(stored.bytes) : "",
      ],
      doubles: [ms, stored?.version ?? -1],
    });
  } catch (err) {
    console.error("Metrics failed:", err);
  }
}

/** Counts an action on a page of this site. It names only the page or the plan. */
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
        // The account Worker names a plan that pays `active`.
        m.plan === "active" ? "pro" : (m.plan ?? ""),
        m.account ? await pseudonym(env, "account", m.account) : "",
        m.plop ? await pseudonym(env, "plop", m.plop) : "",
        m.channel ?? (req ? channel(req) : "job"),
      ],
      doubles: [m.ms ?? -1, m.n ?? -1],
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
  /** The state of a plan, or the plan of a reservation. */
  plan?: string;
  /** The identifier of an account. */
  account?: string;
  /** The identifier of a Plop. */
  plop?: string;
  channel?: string;
  /** The duration in milliseconds. */
  ms?: number;
  /** How many items the event covers. */
  n?: number;
};

/**
 * Records an API call that did not reach its goal, with the action and the
 * error code. The answer goes on to the client without a change.
 */
export async function judged(
  env: Env,
  req: Request,
  action: string,
  work: Promise<Response>,
) {
  const began = Date.now();
  const refused = (code: unknown) =>
    mark(env, req, {
      event: "refused",
      ok: false,
      code: `${action}.${typeof code === "string" ? code : "failed"}`,
      ms: Date.now() - began,
    });
  let res: Response;
  try {
    res = await work;
  } catch (err) {
    await refused("internal");
    throw err;
  }
  if (env.METRICS && res.status >= 400)
    await refused(
      await res
        .clone()
        .json<{ code?: unknown }>()
        .then((body) => body.code)
        .catch(() => undefined),
    );
  return res;
}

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
