// ABOUTME: Model of a published Plop for the stateful fuzzer: generators for
// ABOUTME: valid file maps, and the answers that the Worker must give.
import { mediaType } from "../src/core/media";
import { downloadType } from "../src/core/text";
import { hex, preview, root } from "./harness";
import * as g from "./gen";

export type File = {
  path: string;
  bytes: Uint8Array;
  digest: string;
  /** The value that the publish request held for this file. */
  body: unknown;
};
/** One committed version, to ask for a file of an older version. */
export type State = {
  version: number;
  files: File[];
  entry: string;
  /** The title as the database keeps it. */
  title: string;
};
export type Plop = {
  id: string;
  slug: string;
  token: string;
  created: number;
  version: number;
  expires: number;
  /** The earlier versions, the oldest first. */
  old: State[];
  files: File[];
  entry: string;
  /** The title as the database keeps it. */
  title: string;
  alive: boolean;
  /** The digests of the files that a request stored under the Plop without
   * a commit. The Worker finds them, so a request that names one needs no
   * upload. */
  loose: Set<string>;
  /** Each retry key with the request that used it, the version it made and
   * the title that the answer gave. */
  keys: {
    key: string;
    body: string;
    version: number;
    name: string;
    files: File[];
  }[];
  /** Each file of at most 200 KB that a version stored, by digest. */
  stored: Map<string, File>;
};
const encoder = new TextEncoder();
/** Joins the path pieces the way the Worker encodes them in an address. */
export const encPath = (path: string) =>
  path.split("/").map(encodeURIComponent).join("/");
/** The file list in the order of the manifest: by code unit. */
export const sorted = (files: File[]) =>
  [...files].sort((a, b) => (a.path < b.path ? -1 : 1));
export const shape = (files: File[]) =>
  JSON.stringify(sorted(files).map((f) => [f.path, f.digest, f.bytes.length]));
/** The rule of the Worker for one title text. */
const cleanTitle = (text: string) => {
  const cut = text
    .normalize("NFC")
    .toWellFormed()
    .replace(/[\p{Cc}\p{Cf}\ufffe\uffff]/gu, " ")
    .trim()
    .slice(0, 120);
  const name = /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
  return name.trimEnd();
};
/** The stored title, by the rule of the Worker. */
export const titleOf = (input: unknown, fallback: string) =>
  cleanTitle(typeof input === "string" ? input : "") || cleanTitle(fallback);
/** The entry that the Worker picks when a request names none. */
export function defaultEntry(paths: string[]) {
  const md = paths.filter((p) => p.endsWith(".md"));
  return paths.includes("index.html")
    ? "index.html"
    : md.length === 1
      ? md[0]
      : paths.length === 1
        ? paths[0]
        : null;
}

// Each piece passes the path rule of the Worker: no backslash, question
// mark, hash, percent, control or format character, and no empty name.
const stems = [
  "index",
  "readme",
  "main",
  "report",
  "data",
  "notes",
  "docs",
  "img",
  "a",
  "b",
  "x y",
  "ü",
  "é",
  "日本語",
  "😀",
  ".hidden",
  "-lead",
  "trail-",
  "a.b.c",
  "~$f",
  "(1)",
  "[x]",
  "r+w",
  "x=y",
  "x,y",
  "x;y",
  "x'y",
  'x"y',
  "x&y",
  "x!y",
  "x*y",
  "x(y)",
  "__proto__",
  "constructor",
  "toString",
  "a b c",
  " lead",
  "trail ",
  "a..b",
  "UPPER",
  "MiXeD",
  "0",
  "-",
  "_",
  "a".repeat(63),
  "😀".repeat(12),
  "ＦＵＬＬ",
  "ﬁle",
  "ı",
  "Ȉ",
];
const exts = [
  "",
  ".html",
  ".htm",
  ".md",
  ".markdown",
  ".json",
  ".csv",
  ".txt",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".avif",
  ".pdf",
  ".mp4",
  ".webm",
  ".js",
  ".mjs",
  ".css",
  ".svg",
  ".xml",
  ".zip",
  ".HTML",
  ".MD",
  ".Json",
  ".PDF",
  ".Mp4",
  ".TXT",
  ".dat",
  ".bin",
];
/** A relative path of one to three names. */
export const name = () =>
  Array.from({ length: g.int(1, 3) }, () => g.pick(stems)).join("/") +
  g.pick(exts);
/** A path of the name pieces that is not part of a bundle. */
export const oddPath = () =>
  g.pick([
    name(),
    "../" + name(),
    "a/../b",
    "%2e%2e/x",
    "a\\b",
    "a%b",
    "a#b",
    "a?b",
    "a%00b",
    "a%ed%a0%80b",
    "a%2fb",
    "a\u200bb",
    "a/./b",
    "//a",
    "a//b",
    ".",
    "..",
    "a/..",
    "x".repeat(600),
    "a.".repeat(300) + "x",
  ]);

/**
 * A file map that passes the rules of the Worker, with its model. A part of
 * the files can be staged: the request then names only their digest and size.
 */
export async function bundle(max: number, stagedRate = 0) {
  const files: Record<string, unknown> = Object.create(null);
  const model: File[] = [];
  const seen = new Set<string>();
  let inline = 0;
  for (let i = 0, n = g.int(1, max); i < n; i++) {
    const path = name().normalize("NFC");
    if (seen.has(path)) continue;
    seen.add(path);
    const media = Boolean(mediaType(path));
    const staged = g.chance(stagedRate);
    const text = g.text(3500);
    const bytes = staged
      ? g.chance(0.1)
        ? new Uint8Array()
        : g.chance(0.3)
          ? g.oddBytes()
          : g.chance(0.08)
            ? // Above the reader page limit, so the text streams.
              g.bytes(1050000)
            : g.bytes(g.int(1, 60000))
      : media
        ? g.chance(0.5)
          ? g.oddBytes()
          : g.bytes(g.int(0, 2500))
        : encoder.encode(text);
    // Inline content is limited to 30,720 bytes.
    if (!staged && inline + bytes.length > 28500) break;
    if (!staged) inline += bytes.length;
    const digest = await hex(bytes);
    const body = staged
      ? { sha256: digest, size: bytes.length }
      : media
        ? { base64: g.b64(bytes) }
        : text;
    files[path] = body;
    model.push({ path, bytes, digest, body });
  }
  return { files, model };
}

/** Values for the title field. `undefined` omits the field. */
export const titles: unknown[] = [
  undefined,
  undefined,
  "",
  " ",
  "\u0000",
  "a\u0000b",
  "\ud800",
  "a\ud800b",
  "\ud83d",
  "\ude00",
  "\uffff",
  "a\ufffeb",
  "\ufffe",
  "\ufdd0",
  "\u{10ffff}",
  "\u{10fffe}",
  "\u{1ffff}",
  "x".repeat(119) + "😀",
  "x".repeat(120) + "y",
  "😀".repeat(61),
  "<b>&amp;</b> — 東京",
  "a".repeat(130),
  "\u202e",
  "\u200b",
  "\ufeff",
  "\n\t",
  "é",
  "e\u0301",
  "a b".repeat(80),
  "x,y;z:'\"()!",
  "`code`",
  "${x}",
  "{{x}}",
  "\\",
  "-->",
  "<!--",
  "]]>",
  "<script>alert(1)</script>",
  "index.html",
  "😀 🎉 🚀",
  "\u0301",
  "\u034f",
  "\u180b",
  "\u0085",
  "\u0007\u0007\u0007",
  "\uFEFFtitle",
  "a\u007fb",
  // A title that is not a string takes the name of the entry file.
  null,
  0,
  5,
  true,
  {},
  [],
  { a: "<b>&amp;</b>" },
  ["a", "b"],
  { toString: 1 },
];

export type Mode = {
  dest?: string;
  download: boolean;
  range?: string;
  origin?: string;
  referer?: string;
};
export type Want = {
  status: number;
  kind:
    | "bytes"
    | "json"
    | "text"
    | "html"
    | "empty"
    | "media page"
    | "video page"
    | "reader";
  from?: number;
  to?: number;
  /** The Content-Type of an answer that returns a body. */
  type?: string;
  /** The size of the stored file, for the Content-Range of a 416. */
  size?: number;
};
const htmlType = "text/html;charset=utf-8";
const refusal: Want = { status: 404, kind: "text" };
/**
 * The answer that the preview origin must give for one file of a live
 * version. The file serves inside the viewer and as a download only.
 */
export function expectAsset(file: File | null, m: Mode): Want {
  if (m.referer) {
    let from = "";
    try {
      from = new URL(m.referer).origin;
    } catch {
      // An address that does not parse is not one of ours.
    }
    if (from !== preview && from !== root) return { status: 404, kind: "json" };
  }
  if (!file)
    return {
      status: 404,
      kind: m.dest === "iframe" ? "html" : "json",
    };
  const type = mediaType(file.path);
  const size = file.bytes.length;
  if (type?.startsWith("video/") && m.dest !== undefined && !m.download) {
    if (m.dest === "video") {
      // A request without a range gets the whole file and no Content-Range.
      if (m.range === undefined) return { status: 200, kind: "bytes", type };
      const t = m.range.match(/^bytes=(\d*)-(\d*)$/);
      let start = -1;
      let end = -1;
      if (t && (t[1] || t[2]) && size > 0) {
        if (!t[1]) {
          const suffix = Number(t[2]);
          if (suffix > 0) {
            start = Math.max(0, size - suffix);
            end = size - 1;
          }
        } else {
          start = Number(t[1]);
          end = t[2] ? Math.min(Number(t[2]), size - 1) : size - 1;
        }
      }
      if (start < 0 || start >= size || end < start)
        return { status: 416, kind: "empty", size };
      return { status: 206, kind: "bytes", type, from: start, to: end };
    }
    if (m.dest === "iframe")
      return { status: 200, kind: "video page", type: htmlType };
    return refusal;
  }
  if (type && !m.download) {
    if (m.dest === "iframe")
      return { status: 200, kind: "media page", type: htmlType };
    // The PDF reader runs in a frame with the origin "null".
    const reader =
      type === "application/pdf" && m.dest === "empty" && m.origin === "null";
    if (reader || (m.dest === "image" && type.startsWith("image/")))
      return { status: 200, kind: "bytes", type };
    return refusal;
  }
  if (m.download)
    return { status: 200, kind: "bytes", type: downloadType(file.path) };
  const types: Record<string, string> = {
    html: "text/html",
    js: "text/javascript",
    css: "text/css",
    json: "application/json",
    md: "text/plain",
  };
  const ext = file.path.split(".").pop()?.toLowerCase() ?? "";
  const html = types[ext] === "text/html";
  if (m.dest === "document" || (html && m.dest !== "iframe")) return refusal;
  const reader = !html && m.dest === "iframe";
  return {
    status: 200,
    kind: reader ? "reader" : "bytes",
    type:
      (reader ? "text/html" : (types[ext] ?? "text/plain")) + ";charset=utf-8",
  };
}
