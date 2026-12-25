// ABOUTME: Is the Worker of Ploplet: the live room of a viewer, the entry
// ABOUTME: of each request, and the cleanup job of holds and expired Plops.
import { DurableObject } from "cloudflare:workers";
import { route } from "./routes";
import { error } from "./core/ax";
import { settleEnding, settleHolds } from "./handlers/keep";
import { purge } from "./handlers/publish";
import { mark } from "./metrics";

export interface Env {
  ASSETS: Fetcher;
  APP_ORIGIN: string;
  PREVIEW_ORIGIN: string;
  DB: D1Database;
  FILES: R2Bucket;
  ROOM: DurableObjectNamespace<LiveRoom>;
  /** Keys the write tokens, Plop ids, upload tickets and rate buckets. */
  PLOPLET_SECRET: string;
  /** Resend API key and segment ID. Without the key, the waitlist is closed. */
  RESEND_API_KEY?: string;
  RESEND_SEGMENT_ID?: string;
  /** Sender of the waitlist confirmation, for example `Ploplet <a@b.c>`. */
  RESEND_FROM?: string;
  /** Chrome origin trial token, so visitors get WebMCP without a flag. */
  WEBMCP_TOKEN?: string;
  /** Usage events. Without the binding, the Worker records nothing. */
  METRICS?: AnalyticsEngineDataset;
  /** The Letware account Worker. Without it, accounts and Pro are off. */
  ACCOUNT?: Fetcher;
  /** The address of the account Worker for a browser. */
  ACCOUNT_ORIGIN?: string;
  /** The token that names Ploplet in its calls to the account Worker. */
  ACCOUNT_TOKEN?: string;
}
const maxRoomSockets = 100;
export class LiveRoom extends DurableObject<Env> {
  async fetch(request: Request) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return error(426, "upgrade", "WebSocket required.");
    if (this.ctx.getWebSockets().length >= maxRoomSockets)
      return error(429, "limited", "Too many live viewers.", "Try again later.");
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    const until = request.headers.get("Expires-At");
    // A Plop that does not expire has no alarm. A keep removes an old one.
    if (until !== null) await this.ctx.storage.setAlarm(Number(until));
    else await this.ctx.storage.deleteAlarm();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  async notify(version: number) {
    for (const ws of this.ctx.getWebSockets()) ws.send(String(version));
  }
  /** Moves the close of open viewers to a new expiry, and tells them. */
  async extend(expires: number) {
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) return;
    await this.ctx.storage.setAlarm(expires);
    for (const ws of sockets) ws.send("expires");
  }
  /**
   * Closes open viewers after a delete, or after a change of the password
   * of a Plop. Code 4000 tells them to reload. `reason` names the cause.
   */
  async close(reason = "Deleted") {
    for (const ws of this.ctx.getWebSockets()) ws.close(4000, reason);
    await this.ctx.storage.deleteAlarm();
  }
  async alarm() {
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, "Expired");
  }
}
export default {
  async fetch(request, env) {
    let response: Response;
    try {
      const isHead = request.method === "HEAD";
      response =
        (env.PLOPLET_SECRET ?? "").length < 32
          ? (console.error(
              "PLOPLET_SECRET is missing or shorter than 32 characters.",
            ),
            error(
              503,
              "unavailable",
              "Ploplet is not configured.",
              "Try again later.",
            ))
          : await route(
              // A request with a body can not be the base of a GET request, so
              // the copy starts from the address and takes the headers.
              isHead
                ? new Request(request.url, {
                    method: "GET",
                    headers: request.headers,
                  })
                : request,
              env,
            );
      if (isHead && response.status !== 101)
        response = new Response(null, {
          status: response.status,
          headers: response.headers,
        });
    } catch (err) {
      console.error(err);
      const isPublish = new URL(request.url).pathname === "/v1/publish";
      response = error(
        500,
        "internal",
        "Operation failed.",
        isPublish
          ? "Retry with the same private retry key."
          : "Try again later.",
      );
    }
    // A WebSocket upgrade keeps its own response object.
    if (response.status === 101) return response;
    response = new Response(response.body, response);
    response.headers.set("X-Content-Type-Options", "nosniff");
    if (new URL(request.url).protocol === "https:")
      response.headers.set(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
    return response;
  },
  async scheduled(_, env) {
    // Holds end before the sweep, so that a released Plop can go at once.
    // The sweep also needs the accounts that have no plan.
    // A step that fails does not stop the next one. The run then fails at
    // its end, so that Cloudflare shows it.
    let failure: unknown;
    let free: string[] = [];
    for (const [code, step] of [
      ["holds", () => settleHolds(env, Date.now() + 15000)],
      [
        "plans",
        async () => {
          free = await settleEnding(env, Date.now() + 15000);
        },
      ],
      ["expired", () => sweep(env, Date.now() + 25000, free)],
      ["orphans", () => orphans(env, Date.now() - 3600000)],
    ] as const)
      try {
        await step();
      } catch (err) {
        console.error("Cleanup failed:", code, err);
        await mark(env, null, { event: "cleanup", ok: false, code });
        failure ??= err;
      }
    if (failure) throw failure;
  },
} satisfies ExportedHandler<Env>;

// Each run stops at the deadline or after this many batches. The cron runs
// every 10 minutes, so a backlog clears over the next runs.
const plopBatch = 50;
const plopBatches = 4;
const uploadBatch = 200;
const uploadBatches = 5;
// An expired Plop of an account waits this long for an answer about its plan.
const planWait = 7 * 86400000;

/**
 * Deletes expired Plops, abandoned uploads and old rate buckets. It records
 * how many Plops went and whether each delete worked. `free` names the
 * accounts that have no plan. An expired Plop of another account stays,
 * because a payment can still keep it.
 */
export async function sweep(env: Env, deadline: number, free: string[] = []) {
  const now = Date.now();
  const failed = new Set<string>();
  let gone = 0;
  for (let i = 0; i < plopBatches && Date.now() < deadline; i++) {
    const rows = await env.DB.prepare(
      // A claim that waits for its payment holds its Plop until `claim_until`.
      `SELECT id FROM plops WHERE permanent=0 AND expires<=?1 AND (claim_until IS NULL OR claim_until<=?1)
        AND (owner IS NULL OR expires<=?2 OR owner IN (SELECT value FROM json_each(?3))) LIMIT ?4`,
    )
      .bind(now, now - planWait, JSON.stringify(free), plopBatch)
      .all<{ id: string }>();
    let progressed = false;
    for (const { id } of rows.results) {
      if (Date.now() >= deadline) break;
      if (failed.has(id)) continue;
      try {
        await purge(env, id, now);
        progressed = true;
        gone++;
      } catch (err) {
        failed.add(id);
        console.error("Purge failed:", id, err);
      }
    }
    if (!progressed || rows.results.length < plopBatch) break;
  }
  // Abandoned uploads: delete bytes that no committed version and no live
  // upload references.
  for (let i = 0; i < uploadBatches && Date.now() < deadline; i++) {
    const stale = await env.DB.prepare(
      `SELECT token_hash,id,digest,
        EXISTS(SELECT 1 FROM plop_versions v WHERE v.id=u.id AND instr(v.manifest,'"digest":"'||u.digest||'"')>0)
        OR EXISTS(SELECT 1 FROM uploads w WHERE w.id=u.id AND w.digest=u.digest AND w.expires>?1) AS kept
       FROM uploads u WHERE u.expires<=?1 LIMIT ?2`,
    )
      .bind(now, uploadBatch)
      .all<{ token_hash: string; id: string; digest: string; kept: number }>();
    const rows = stale.results;
    if (!rows.length) break;
    const keys = [
      ...new Set(rows.filter((r) => !r.kept).map((r) => r.id + "/" + r.digest)),
    ];
    if (keys.length) await env.FILES.delete(keys);
    // D1 binds at most 100 values in one statement.
    const statements = [];
    for (let j = 0; j < rows.length; j += 90) {
      const part = rows.slice(j, j + 90).map((r) => r.token_hash);
      statements.push(
        env.DB.prepare(
          `DELETE FROM uploads WHERE token_hash IN (${part.map(() => "?").join(",")})`,
        ).bind(...part),
      );
    }
    await env.DB.batch(statements);
    if (rows.length < uploadBatch) break;
  }
  await env.DB.prepare("DELETE FROM rate_buckets WHERE expires<=?")
    .bind(now)
    .run();
  await mark(env, null, {
    event: "cleanup",
    ok: !failed.size,
    code: "expired",
    n: failed.size || gone,
    ms: Date.now() - now,
  });
}

/**
 * Deletes stored files that belong to no Plop and no pending upload, if
 * they are older than `before`. A failed or interrupted request can leave
 * one. Each run reads about 1,000 files from a random place, so the runs
 * cover the whole bucket over time and need no saved position.
 */
export async function orphans(env: Env, before: number) {
  const startAfter = crypto.randomUUID().slice(0, 4);
  const tail = await env.FILES.list({ startAfter });
  const objects = [...tail.objects];
  // The run reached the end of the bucket, so continue from its start.
  if (!tail.truncated) objects.push(...(await env.FILES.list()).objects);
  const old = new Map<string, Set<string>>();
  for (const { key, uploaded } of objects) {
    const id = key.match(/^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\//)?.[1];
    if (!id || uploaded.getTime() >= before) continue;
    old.set(id, (old.get(id) ?? new Set()).add(key));
  }
  if (!old.size) return;
  const lost = await env.DB.prepare(
    `SELECT value AS id FROM json_each(?) WHERE
      NOT EXISTS(SELECT 1 FROM plops p WHERE p.id=value)
      AND NOT EXISTS(SELECT 1 FROM uploads u WHERE u.id=value)`,
  )
    .bind(JSON.stringify([...old.keys()]))
    .all<{ id: string }>();
  const keys = lost.results.flatMap(({ id }) => [...old.get(id)!]);
  // R2 deletes at most 1,000 keys in one call.
  for (let i = 0; i < keys.length; i += 1000)
    await env.FILES.delete(keys.slice(i, i + 1000));
  if (keys.length)
    await mark(env, null, { event: "cleanup", code: "orphans", n: keys.length });
}
