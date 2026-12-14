import type { Env } from "./index";
import { viewer } from "./handlers/viewer";
import { serve } from "./core/preview";
import { byteRange, media, mediaType, video } from "./core/media";
import { missing } from "./core/ax";
import { brand } from "./brand";

// Files live in public/examples/<key>/ and ship as static assets.
const samples = [
  {
    key: "rayuka",
    label: "Interactive primer",
    title: "Systems thinking: a visual primer",
    entry: "index.html",
    files: ["index.html"],
  },
  {
    key: "kinato",
    label: "Report with charts and video",
    title: "Qwen4 with a loop adapter: a benchmark",
    entry: "index.html",
    files: [
      "index.html",
      "galaxy.png",
      "codec.png",
      "speed.png",
      "galaxy-looped-3.mp4",
      "galaxy-looped-3.jpg",
    ],
  },
  {
    key: "miyuma",
    label: "Model and report, two pages",
    title: "Agent sandbox market size, 2026–2030",
    entry: "index.html",
    files: ["index.html", "report.html"],
  },
];

export const gallery = samples
  .map(
    (s) =>
      `<li><a href="/examples/${s.key}"><b>${s.title}</b><span>${s.label}</span><i aria-hidden="true">↗</i></a></li>`,
  )
  .join("");

async function file(env: Env, req: Request, key: string, path: string) {
  const res = await env.ASSETS.fetch(
    new URL("/examples/" + key + "/" + path, req.url),
  );
  return res.ok ? res.arrayBuffer() : null;
}

export async function examplePage(req: Request, env: Env) {
  const u = new URL(req.url);
  const preview = u.origin === env.PREVIEW_ORIGIN;
  const [, key, rest] =
    u.pathname.match(/^\/examples\/([a-z]+)(?:\/(.+)|\.md)?$/) ?? [];
  const sample = samples.find((s) => s.key === key);
  if (!sample) return missing();
  const { title, entry, files } = sample;
  const path = "/examples/" + key;
  const base = env.PREVIEW_ORIGIN + path + "/";
  if (preview) {
    const name = rest && decodeURIComponent(rest);
    if (!name || !files.includes(name)) return missing();
    const bytes = await file(env, req, key, name);
    if (!bytes) return missing();
    const dest = req.headers.get("Sec-Fetch-Dest");
    if (u.searchParams.get("download") === "1")
      return new Response(bytes, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": "attachment; filename=" + name,
        },
      });
    const type = mediaType(name);
    if (type?.startsWith("video/")) {
      const range = byteRange(req.headers.get("Range"), bytes.byteLength);
      return video(
        range ? bytes.slice(range.offset, range.offset + range.length) : bytes,
        type,
        bytes.byteLength,
        range,
        dest,
        base + name,
        env.APP_ORIGIN,
      );
    }
    if (type)
      return media(bytes, type, env.PREVIEW_ORIGIN, dest, env.APP_ORIGIN);
    return serve(bytes, name, base, env.APP_ORIGIN, dest, brand.accent);
  }
  if (rest) return missing();
  if (
    u.pathname.endsWith(".md") ||
    req.headers.get("Accept")?.includes("text/markdown")
  ) {
    const bytes = await file(env, req, key, entry);
    if (!bytes) return missing();
    return new Response(new TextDecoder().decode(bytes.slice(0, 16384)), {
      headers: { "Content-Type": "text/plain;charset=utf-8" },
    });
  }
  return viewer(env, {
    title,
    path,
    src: base + entry,
    entry,
    version: 1,
    expires: 0,
    assets: files.map((p) => ({ path: p, size: 0, digest: "" })),
  });
}
