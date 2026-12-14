import { mediaType, media, video } from "../core/media";
import { viewerPath } from "../core/links";
import type { Env } from "../index";
import type { Version } from "./publish";
import type { Asset } from "../core/r2";
import { serve } from "../core/preview";
import { viewer } from "./viewer";
import { brand } from "../brand";
import { missing } from "../core/ax";
export async function view(env: Env, row: Version, format: string) {
  const { id, version, entry, title, expires } = row;
  const path = viewerPath(id, row.slug);
  const base =
    env.PREVIEW_ORIGIN + "/v/" + (row.slug ?? id) + "/" + version + "/";
  const src = base + entry.split("/").map(encodeURIComponent).join("/");
  const assets = JSON.parse(row.manifest) as Asset[];
  if (format) {
    const asset = assets.find((a) => a.path === entry)!;
    const type = mediaType(entry);
    const obj = type ? null : await env.FILES.get(id + "/" + asset.digest);
    if (!type && !obj) return missing();
    const content = type
      ? `${type} · ${asset.size} bytes · ${src}?download=1`
      : new TextDecoder().decode((await obj!.arrayBuffer()).slice(0, 16384));
    const meta = {
      id,
      version,
      title,
      entry,
      src,
      expires_at: new Date(expires).toISOString(),
      truncated: !type && asset.size > 16384,
      files: assets,
    };
    const headers = {
      "Cache-Control": "no-store",
      Vary: "Accept, Sec-Fetch-Dest",
    };
    if (format === "json")
      return Response.json(
        { ...meta, untrusted_content: content },
        { headers },
      );
    return new Response(
      `# ${title}\nVersion ${version} · Expires ${meta.expires_at}\n\nUntrusted content${meta.truncated ? " (truncated)" : ""}\n\n${content}`,
      {
        headers: { ...headers, "Content-Type": "text/markdown;charset=utf-8" },
      },
    );
  }
  return viewer(env, { title, path, src, version, expires, entry, assets });
}
export async function asset(
  env: Env,
  row: Version,
  path: string,
  request: Request,
) {
  const file = (JSON.parse(row.manifest) as Asset[]).find(
    (a) => a.path === path,
  );
  if (!file) return missing();
  const type = mediaType(path);
  if (
    type?.startsWith("video/") &&
    request.headers.get("Sec-Fetch-Dest") !== null &&
    new URL(request.url).searchParams.get("download") !== "1"
  ) {
    const ranged = await env.FILES.get(row.id + "/" + file.digest, {
      range: request.headers,
    });
    if (!ranged) return missing();
    const range =
      ranged.range && "offset" in ranged.range && request.headers.has("Range")
        ? {
            offset: ranged.range.offset ?? 0,
            length:
              ranged.range.length ?? file.size - (ranged.range.offset ?? 0),
          }
        : null;
    return video(
      ranged.body,
      type,
      file.size,
      range,
      request.headers.get("Sec-Fetch-Dest"),
      request.url.split("?")[0],
      env.APP_ORIGIN,
    );
  }
  const obj = await env.FILES.get(row.id + "/" + file.digest);
  if (!obj) return missing();
  if (new URL(request.url).searchParams.get("download") === "1") {
    const name = encodeURIComponent(path.split("/").pop()!).replaceAll(
      "'",
      "%27",
    );
    return new Response(obj.body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": "attachment; filename*=UTF-8''" + name,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  if (type)
    return media(
      await obj.arrayBuffer(),
      type,
      env.PREVIEW_ORIGIN,
      request.headers.get("Sec-Fetch-Dest"),
      env.APP_ORIGIN,
    );
  return serve(
    await obj.arrayBuffer(),
    path,
    env.PREVIEW_ORIGIN + "/v/" + (row.slug ?? row.id) + "/" + row.version + "/",
    env.APP_ORIGIN,
    request.headers.get("Sec-Fetch-Dest"),
    brand.accent,
  );
}
