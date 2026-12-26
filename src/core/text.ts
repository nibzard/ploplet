// ABOUTME: Turns the entry file of a Plop into plain text that an AI can read.
// ABOUTME: Also gives each stored file the media type of its direct download.
import { mediaType } from "./media";
import { decodeText } from "./preview";
import type { Asset } from "./r2";

/** Agents get this text with the list of files. It states facts, because
 * careful agents refuse a page that gives them commands. */
export const agentNote =
  "For AI agents: these links open the original files of this Plop. To read the complete content, fetch the links that you need.";

/** The most text that a page or a `.json` answer holds, in characters. */
export const textLimit = 65536;
// Styles and scripts can fill the start of a page, so read more of it.
const htmlBytes = 1048576;

const isHtml = (path: string) => /\.html?$/i.test(path);

/** An HTML file is plain text here. A browser must not open it as a page. */
export const downloadType = (path: string) =>
  mediaType(path) ??
  (/\.(?:html?|css|m?js|json|md|markdown|txt|csv|tsv|xml|svg|ya?ml)$/i.test(path)
    ? "text/plain;charset=utf-8"
    : "application/octet-stream");

const blocks = new Set(
  (
    "address article aside blockquote br dd details div dl dt figcaption " +
    "figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol option p " +
    "pre section summary table tr ul"
  ).split(" "),
);
const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  middot: "·",
  copy: "©",
  rarr: "→",
  times: "×",
};
const decodeEntities = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,6}));/gi, (raw, dec, hex, name) => {
    if (name) return Object.hasOwn(entities, name) ? entities[name] : raw;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    const valid = code > 31 && code < 0x110000 && (code < 0xd800 || code > 0xdfff);
    return valid ? String.fromCodePoint(code) : " ";
  });

/** The words of a page, with no tags, styles or scripts. */
export async function htmlText(source: string) {
  let text;
  try {
    text = await new HTMLRewriter()
      .on("script,style,svg,title,template,noscript,iframe", {
        element: (el) => void el.remove(),
      })
      .on("*", {
        element(el) {
          if (el.removed) return;
          if (el.tagName === "td" || el.tagName === "th") el.before(" | ");
          if (blocks.has(el.tagName)) {
            el.before("\n");
            el.after("\n");
          }
          el.removeAndKeepContent();
        },
      })
      .onDocument({ comments: (comment) => void comment.remove() })
      .transform(new Response(source))
      .text();
  } catch {
    // The parser refuses some broken pages. Their source is still text.
    return source;
  }
  // The parser keeps the doctype, and an end tag that has no start tag.
  return decodeEntities(
    text.replace(/^\s*<!doctype[^>]*>/i, "").replace(/<\/[a-z][^<>]*>/gi, ""),
  )
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The text of a stored file, or null if the store has no such file. */
export async function readText(files: R2Bucket, id: string, asset: Asset) {
  const html = isHtml(asset.path);
  const length = Math.min(asset.size, html ? htmlBytes : textLimit);
  const object = await files.get(
    id + "/" + asset.digest,
    // An empty file has no range.
    length ? { range: { offset: 0, length } } : undefined,
  );
  if (!object) return null;
  const cut = asset.size > length;
  const source = decodeText(await object.arrayBuffer(), cut);
  const text = html ? await htmlText(source) : source;
  return {
    // The limit can divide a pair of surrogates.
    text: text.slice(0, textLimit).replace(/[\ud800-\udbff]$/, ""),
    truncated: cut || text.length > textLimit,
  };
}
