import { DurableObject } from "cloudflare:workers";
import { route } from "./routes";
import { error } from "./core/ax";

export interface Env {
  PDF_ASSETS: Fetcher;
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
  async alarm() {
    for (const ws of this.ctx.getWebSockets()) ws.close(1000, "Expired");
  }
}
export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch {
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
    await env.DB.prepare("DELETE FROM rate_buckets WHERE expires<=?")
      .bind(now)
      .run();
  },
} satisfies ExportedHandler<Env>;
