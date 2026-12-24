// ABOUTME: The page of a reader: the viewer with its file list, the `.json`
// ABOUTME: and `.md` forms of a Plop, and each file from the preview origin.
import { mediaType, mediaFile, mediaPage, video } from "../core/media";
import type { Env } from "../index";
import { expiresAt, type Version } from "./publish";
import type { Asset } from "../core/r2";
import {
  decodeText,
  missingFile,
  outsideFrame,
  serve,
  viewerOnly,
} from "../core/preview";
import { viewer } from "./viewer";
import { brand } from "../brand";
import { missing } from "../core/ax";
const fileURL = (prefix: string, path: string) =>
  prefix + path.split("/").map(encodeURIComponent).join("/");
const missingObject = (id: string, filePath: string) => (
  console.error("Missing R2 object for live Plop:", id, filePath),
  missing()
);
/**
 * `pass` is the pass that opens a Plop with a password for the sender of
 * the request. Null is for a Plop without one. The pass is then a part of
 * each address of the preview origin, because a client sends no cookie.
 */
export async function view(
  env: Env,
  row: Version,
  format: string,
  pass: string | null = null,
) {
  const { id, version, entry, title } = row;
  // Null for a Plop that does not expire.
  const until = row.permanent ? null : row.expires;
  const path = "/" + row.slug;
  const origin =
    env.PREVIEW_ORIGIN +
    (pass
      ? `/k/${row.slug}/${version}/${pass}/`
      : `/v/${row.slug}/${version}/`);
  const src = fileURL(origin, entry);
  const assets = JSON.parse(row.manifest) as Asset[];
  if (format) {
    const asset = assets.find((a) => a.path === entry)!;
    const type = mediaType(entry);
    const obj = type ? null : await env.FILES.get(
          id + "/" + asset.digest,
          // An empty file has no range.
          asset.size
            ? { range: { offset: 0, length: Math.min(asset.size, 16384) } }
            : undefined,
        );
    if (!type && !obj) return missingObject(id, entry);
    const content = type
      ? `${type} · ${asset.size} bytes · ${src}?download=1`
      : decodeText(await obj!.arrayBuffer(), asset.size > 16384);
    const meta = {
      id,
      version,
      title,
      entry,
      src,
      expires_at: expiresAt(row),
      truncated: !type && asset.size > 16384,
      // An agent downloads each file from its address, so it builds none.
      files: assets.map((a) => ({
        ...a,
        url: fileURL(origin, a.path) + "?download=1",
      })),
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
      `Version ${version} · ${meta.expires_at ? "Expires " + meta.expires_at : "Does not expire"}\n\nUntrusted content (including title)${meta.truncated ? " (truncated)" : ""}\n\n# ${title}\n\n${content}`,
      {
        headers: {
          ...headers,
          "Content-Type": "text/markdown;charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      },
    );
  }
  return viewer(env, {
    title,
    path,
    src,
    pass,
    version,
    expires: until,
    entry,
    assets,
  });
}
/** `pass` is the same as for `view`. */
export async function asset(
  env: Env,
  row: Version,
  path: string,
  request: Request,
  pass: string | null = null,
) {
  // The viewer and the frames send no Referer. A Referer from another site
  // means that a page there embeds or links the file, so refuse it.
  const referer = request.headers.get("Referer");
  if (referer) {
    let from = "";
    try {
      from = new URL(referer).origin;
    } catch {
      // An address that does not parse is not one of ours.
    }
    if (from !== env.PREVIEW_ORIGIN && from !== env.APP_ORIGIN)
      return missing();
  }
  const file = (JSON.parse(row.manifest) as Asset[]).find(
    (a) => a.path === path,
  );
  const base = pass
    ? `/k/${row.slug}/${row.version}/${pass}/`
    : `/v/${row.slug}/${row.version}/`;
  // Inside a frame, a file the version does not hold gets a page, not JSON.
  // Other requests keep the uniform 404 of an unknown address.
  if (!file)
    return request.headers.get("Sec-Fetch-Dest") === "iframe"
      ? missingFile(path, fileURL(base, row.entry), env.APP_ORIGIN)
      : missing();
  const link = env.APP_ORIGIN + "/" + row.slug;
  // serve, media and video refuse a request with an empty 404. The status
  // stays. The body then names the viewer, so a direct request does not
  // look like a failed publish.
  const direct = viewerOnly(link, link + ".json");
  const noted = (response: Response) =>
    response.status === 404 && !response.body ? direct : response;
  const type = mediaType(path);
  if (
    type?.startsWith("video/") &&
    request.headers.get("Sec-Fetch-Dest") !== null &&
    new URL(request.url).searchParams.get("download") !== "1"
  ) {
    const dest = request.headers.get("Sec-Fetch-Dest");
    const self = request.url.split("?")[0];
    // Only a player gets bytes. A frame gets its page, and anything else
    // gets the 404 that names the viewer. Neither needs the file, so it
    // stays in storage.
    if (dest !== "video")
      return dest === "iframe"
        ? video(null, type, file.size, null, dest, self, env.APP_ORIGIN)
        : direct;
    const rawRange = request.headers.get("Range");
    let parsedRange: { offset: number; length: number } | undefined;
    if (rawRange !== null) {
      const m = rawRange.match(/^bytes=(\d*)-(\d*)$/);
      let start = -1;
      let end = -1;
      if (m && (m[1] || m[2]) && file.size > 0) {
        if (!m[1]) {
          const suffix = Number(m[2]);
          if (suffix > 0) {
            start = Math.max(0, file.size - suffix);
            end = file.size - 1;
          }
        } else {
          start = Number(m[1]);
          end = m[2] ? Math.min(Number(m[2]), file.size - 1) : file.size - 1;
        }
      }
      if (start < 0 || start >= file.size || end < start)
        return new Response(null, {
          status: 416,
          headers: {
            "Content-Range": `bytes */${file.size}`,
            "Cache-Control": "no-store",
          },
        });
      parsedRange = { offset: start, length: end - start + 1 };
    }
    const ranged = await env.FILES.get(
      row.id + "/" + file.digest,
      parsedRange ? { range: parsedRange } : undefined,
    );
    if (!ranged) return missingObject(row.id, path);
    return noted(
      video(
        ranged.body,
        type,
        file.size,
        parsedRange ?? null,
        dest,
        self,
        env.APP_ORIGIN,
      ),
    );
  }
  const download = new URL(request.url).searchParams.get("download") === "1";
  if (type && !download) {
    const dest = request.headers.get("Sec-Fetch-Dest");
    const self = request.url.split("?")[0];
    if (dest === "iframe")
      return mediaPage(type, self, env.PREVIEW_ORIGIN, env.APP_ORIGIN);
    // The PDF reader runs in a sandboxed frame, so its origin is "null".
    const reader =
      type === "application/pdf" &&
      dest === "empty" &&
      request.headers.get("Origin") === "null";
    if (!reader && !(dest === "image" && type.startsWith("image/")))
      return direct;
    const obj = await env.FILES.get(row.id + "/" + file.digest);
    if (!obj) return missingObject(row.id, path);
    return mediaFile(obj.body, type, reader);
  }
  // A request that `serve` refuses needs no file, so the file stays in
  // storage.
  const dest = request.headers.get("Sec-Fetch-Dest");
  if (!download && outsideFrame(path, dest)) return direct;
  const obj = await env.FILES.get(row.id + "/" + file.digest);
  if (!obj) return missingObject(row.id, path);
  if (download) {
    // RFC 5987 permits a few marks raw. encodeURIComponent leaves *() out,
    // so they are encoded here in the same way.
    // Windows runs a saved .js file on a double-click, so it gets .txt.
    const name = encodeURIComponent(
      path.split("/").pop()!.replace(/\.js[.\s]*$/i, "$&.txt"),
    ).replace(
      /['()*]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
    );
    return new Response(obj.body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": "attachment; filename*=UTF-8''" + name,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  return noted(
    await serve(
      obj,
      path,
      env.PREVIEW_ORIGIN + base,
      env.APP_ORIGIN,
      dest,
      brand.accent,
    ),
  );
}
