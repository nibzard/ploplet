export const limits = {
  inline_bytes: 30720,
  version_bytes: 20 * 1024 * 1024,
  upload_hours: 24,
  files: 100,
  versions: 10,
  hours: 72,
  max_days: 30,
  creates_per_hour: 10,
  writes_per_hour: 60,
  staged_files: 200,
  staged_bytes: 40 * 1024 * 1024,
};
export const noStoreJson = (body: unknown, status?: number) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export function error(
  status: number,
  code: string,
  message: string,
  next_action = "Check the request against the skill and try again.",
) {
  return noStoreJson(
    { code, message, next_action, docs_url: "/SKILL.md" },
    status,
  );
}
export const missing = () => error(404, "not_found", "Resource unavailable.");
/**
 * Cleans a title. The storage keeps UTF-8, which changes one half of a
 * character. The link card draws the title as XML, which refuses two
 * characters. The title has at most 120 characters and does not divide one.
 */
export const cleanTitle = (text: string) => {
  const cut = text
    .normalize("NFC")
    .toWellFormed()
    .replace(/[\p{Cc}\p{Cf}\ufffe\uffff]/gu, " ")
    .trim()
    .slice(0, 120);
  // The cut can divide a character, and it can leave a space at the end.
  const name = /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
  return name.trimEnd();
};
/** Gives the cleaned title, or the cleaned fallback when there is no text. */
export function title(input: unknown, fallback: string) {
  return (
    cleanTitle(typeof input === "string" ? input : "") || cleanTitle(fallback)
  );
}

const htmlEntities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
};

const decodeEntities = (text: string) =>
  text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi,
    (match, dec, hex, name) => {
      if (dec || hex) {
        const code = parseInt(dec ?? hex, dec ? 10 : 16);
        if (code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff))
          return String.fromCodePoint(code);
        return match;
      }
      return htmlEntities[name.toLowerCase()] ?? match;
    },
  );

const stripInlineMarkdown = (text: string) =>
  decodeEntities(
    text
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "$1")
      .replace(/(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)/g, "$1")
      .replace(/\*(?=\S)(.+?)(?<=\S)\*/g, "$1")
      .replace(/(?<!\w)_(?=\S)(.+?)(?<=\S)_(?!\w)/g, "$1")
      .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "$1")
      .replace(/\\([\\`*_{}[\]()#+\-.!])/g, "$1"),
  ).replace(/\s+/g, " ");

export const canExtractTitle = (entry: string) =>
  /\.(?:html?|htm|md|markdown)$/i.test(entry);

/**
 * Extracts a fallback title from an HTML <title> or the first Markdown H1.
 * Returns undefined when the file type is unsupported or has no title.
 */
export function extractTitle(entry: string, text: string): string | undefined {
  if (/\.(?:html?|htm)$/i.test(entry)) {
    const match = text
      .replace(/<!--[\s\S]*?-->/g, "")
      .match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
    if (!match) return undefined;
    return cleanTitle(decodeEntities(match[1]).replace(/\s+/g, " ")) || undefined;
  }
  if (/\.(?:md|markdown)$/i.test(entry)) {
    const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
    let fence = "";
    let prev = "";
    for (const raw of body.split(/\r?\n/)) {
      const line = raw.trimEnd();
      const open = line.match(/^[ ]{0,3}(`{3,}|~{3,})/);
      if (open) {
        if (!fence) fence = open[1];
        else if (
          open[1][0] === fence[0] &&
          open[1].length >= fence.length &&
          /^[ ]{0,3}[`~]+[ \t]*$/.test(line)
        )
          fence = "";
        prev = "";
        continue;
      }
      if (fence) continue;
      const atx = line.match(/^[ ]{0,3}#[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/);
      if (atx) return cleanTitle(stripInlineMarkdown(atx[1])) || undefined;
      if (prev && /^[ ]{0,3}=+[ \t]*$/.test(line))
        return cleanTitle(stripInlineMarkdown(prev)) || undefined;
      prev =
        line.trim() && !/^[ ]{0,3}(?:[#>*+-]|\d+[.)])[ \t]/.test(line)
          ? line.trim()
          : "";
    }
  }
  return undefined;
}
