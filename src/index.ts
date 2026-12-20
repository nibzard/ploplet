import { DurableObject } from "cloudflare:workers";
import { route } from "./routes";
import { error } from "./core/ax";

export interface Env {
  ASSETS: Fetcher;
  APP_ORIGIN: string;
  PREVIEW_ORIGIN: string;
  DB: D1Database;
  FILES: R2Bucket;
  ROOM: DurableObjectNamespace<LiveRoom>;
}
export class LiveRoom extends DurableObject<Env> {
  async fetch(request: Request) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return error(426, "upgrade", "WebSocket required.");
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    await this.ctx.storage.setAlarm(Number(request.headers.get("Expires-At")));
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
  async alarm() {
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, "Expired");
  }
}
export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (err) {
      console.error(err);
      return error(
        500,
        "internal",
        "Operation failed.",
        "Retry with the same private retry key.",
      );
    }
  },
  async scheduled(_, env) {
    const now = Date.now();
    const rows = await env.DB.prepare(
      "SELECT id FROM plops WHERE expires<=? LIMIT 20",
    )
      .bind(now)
      .all<{ id: string }>();
    for (const { id } of rows.results) {
      const list = await env.FILES.list({ prefix: id + "/" });
      if (list.objects.length)
        await env.FILES.delete(list.objects.map((o) => o.key));
      if (!list.truncated)
        await env.DB.prepare("DELETE FROM plops WHERE id=? AND expires<=?")
          .bind(id, now)
          .run();
    }
    // Abandoned uploads: delete bytes that no committed version references.
    const stale = await env.DB.prepare(
      "SELECT token_hash,id,digest FROM uploads WHERE expires<=? LIMIT 50",
    )
      .bind(now)
      .all<{ token_hash: string; id: string; digest: string }>();
    for (const { token_hash, id, digest } of stale.results) {
      const kept = await env.DB.prepare(
        "SELECT 1 FROM plop_versions WHERE id=? AND instr(manifest,?)>0 UNION ALL SELECT 1 FROM uploads WHERE id=? AND digest=? AND expires>? LIMIT 1",
      )
        .bind(id, `"digest":"${digest}"`, id, digest, now)
        .first();
      if (!kept) await env.FILES.delete(id + "/" + digest);
      await env.DB.prepare("DELETE FROM uploads WHERE token_hash=?")
        .bind(token_hash)
        .run();
    }
    await env.DB.prepare("DELETE FROM rate_buckets WHERE expires<=?")
      .bind(now)
      .run();
  },
} satisfies ExportedHandler<Env>;
