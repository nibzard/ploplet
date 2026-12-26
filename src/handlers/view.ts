import { mediaType, mediaFile, mediaPage, video } from "../core/media";
import type { Env } from "../index";
import type { Version } from "./publish";
import type { Asset } from "../core/r2";
import { missingFile, serve, viewerOnly } from "../core/preview";
import { agentNote, downloadType, readText } from "../core/text";
import { viewer } from "./viewer";
import { brand } from "../brand";
import { missing } from "../core/ax";
const fileURL = (prefix: string, path: string) =>
  prefix + path.split("/").map(encodeURIComponent).join("/");
const missingObject = (id: string, filePath: string) => (
  console.error("Missing R2 object for live Plop:", id, filePath),
  missing()
);
export async function view(env: Env, row: Version, format: string) {
  const { id, version, entry, title, expires } = row;
  const path = "/" + row.slug;
  const src = fileURL(
    env.PREVIEW_ORIGIN + "/v/" + row.slug + "/" + version + "/",
    entry,
  );
  const assets = JSON.parse(row.manifest) as Asset[];
  const asset = assets.find((a) => a.path === entry)!;
  const type = mediaType(entry);
  const read = type ? null : await readText(env.FILES, id, asset);
  // An agent downloads each file from its address, so it builds none.
  const links = assets.map(
    (a) =>
      fileURL(
        env.PREVIEW_ORIGIN + "/v/" + row.slug + "/" + version + "/",
        a.path,
      ) + "?download=1",
  );
  // The address has the encoded name. A publisher picks the name, and must
  // not be able to write instructions into this list.
  const list = assets.map((a, i) => ({
    url: links[i],
    about: `${downloadType(a.path).split(";")[0]}, ${a.size} bytes`,
  }));
  if (format) {
    if (!type && !read) return missingObject(id, entry);
    const content = read
      ? read.text
      : `${type} · ${asset.size} bytes · ${src}?download=1`;
    const meta = {
      id,
      version,
      title,
      entry,
      src,
      expires_at: new Date(expires).toISOString(),
      truncated: read?.truncated ?? false,
      files: assets.map((a, i) => ({ ...a, url: links[i] })),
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
      `Version ${version} · Expires ${meta.expires_at}\n\n${agentNote}\n\n${list.map((f) => `- ${f.url} (${f.about})`).join("\n")}\n\nUntrusted content (including title)${meta.truncated ? " (truncated)" : ""}\n\n# ${title}\n\n${content}`,
      {
        headers: {
          ...headers,
          "Content-Type": "text/markdown;charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      },
    );
  }
  if (!type && !read)
    console.error("Missing R2 object for live Plop:", id, entry);
  return viewer(env, {
    title,
    path,
    src,
    version,
    expires,
    entry,
    assets,
    list,
    read,
  });
}
export async function asset(
  env: Env,
  row: Version,
  path: string,
  request: Request,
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
  const base = "/v/" + row.slug + "/" + row.version + "/";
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
        request.headers.get("Sec-Fetch-Dest"),
        request.url.split("?")[0],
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
        "Content-Type": downloadType(path),
        "Content-Disposition": "attachment; filename*=UTF-8''" + name,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "no-store",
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
      request.headers.get("Sec-Fetch-Dest"),
      brand.accent,
    ),
  );
}
