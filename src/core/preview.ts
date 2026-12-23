import { csvTable, jsonTree } from "./readers";
export const frame = (src: string) =>
  `<iframe title="Published content" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${src}"></iframe>`;

// A larger text file shows as plain text. It streams, so its size costs no
// memory, and hostile Markdown costs little time.
const formattedBytes = 1048576;

type Stored = {
  body: ReadableStream;
  size: number;
  text(): Promise<string>;
};

export async function serve(
  file: Stored,
  path: string,
  base: string,
  parent: string,
  dest: string | null,
  accent = "#181715",
) {
  const types: Record<string, string> = {
    html: "text/html",
    js: "text/javascript",
    css: "text/css",
    json: "application/json",
    md: "text/plain",
  };
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const type = types[ext] ?? "text/plain";
  const html = type === "text/html";
  if (dest === "document" || (html && dest !== "iframe")) {
    await file.body.cancel();
    return new Response(null, { status: 404 });
  }
  // Text shown as the page itself gets a reader document instead of
  // browser-default monospace. Subresources keep their raw bytes.
  const reader = !html && dest === "iframe";
  const policy = html
    ? `sandbox allow-scripts; script-src 'unsafe-inline' ${base}; style-src 'unsafe-inline' ${base}; img-src data: ${base}; media-src ${base}`
    : reader
      ? "sandbox allow-scripts; script-src 'unsafe-inline'; style-src 'unsafe-inline'"
      : "sandbox";
  const body = reader
    ? file.size > formattedBytes
      ? file.body.pipeThrough(rawDocument(accent))
      : readerPage(await file.text(), ext, accent)
    : file.body;
  return new Response(body, {
    headers: {
      "Content-Type": (reader ? "text/html" : type) + ";charset=utf-8",
      "Cache-Control": "no-store",
      Vary: "Accept, Sec-Fetch-Dest",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": `default-src 'none'; ${policy}; frame-ancestors ${parent}; base-uri 'none'; form-action 'none'`,
    },
  });
}

const escTest = /[&<>"']/;
const escRe = /[&<>"']/g;
const escMap: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const esc = (s: string) =>
  escTest.test(s) ? s.replace(escRe, (c) => escMap[c]) : s;

const refusal = {
  "Cache-Control": "no-store",
  Vary: "Accept, Sec-Fetch-Dest",
  "X-Content-Type-Options": "nosniff",
};

/**
 * 404 text for a request that names a stored file but does not come from
 * the viewer frame. The status stays 404, and the file is not served.
 */
export function viewerOnly(open: string, list: string) {
  return new Response(
    `This address serves the file to the viewer page only. A direct request returns 404 by design.\n\nViewer: ${open}\nFiles and digests: ${list}\n`,
    {
      status: 404,
      headers: {
        ...refusal,
        "Content-Type": "text/plain;charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    },
  );
}

/**
 * 404 page for a frame that asks for a file that the published version
 * does not hold. The page has no script. `start` is the address of the
 * entry file on the preview origin.
 */
export function missingFile(path: string, start: string, parent: string) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>File not found</title><style>
html{background:#fff;color:#1c1c1c;font:17px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
body{margin:0;padding:clamp(24px,6vw,56px)}
main{max-width:34em}
h1{font-size:1.45em;font-weight:600;letter-spacing:-.015em;margin:0 0 .6em}
code{font:.88em ui-monospace,"SF Mono",Menlo,Consolas,monospace;background:#f5f5f4;border-radius:4px;padding:.1em .35em;overflow-wrap:anywhere}
p{margin:0 0 1em}
.muted{color:#6e6e6e}
a{color:#181715;text-underline-offset:3px}
</style><body><main><h1>File not found</h1><p><code>${esc(path)}</code> is not part of this publication. The publisher may have left it out.</p><p class="muted"><a href="${esc(start)}">Back to the first page</a></p></main></body></html>`,
    {
      status: 404,
      headers: {
        ...refusal,
        "Content-Type": "text/html;charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; sandbox; style-src 'unsafe-inline'; frame-ancestors ${parent}; base-uri 'none'; form-action 'none'`,
      },
    },
  );
}

/** The whole reader page. The viewer in the browser calls it too. */
export function readerPage(
  text: string,
  ext: string,
  accent: string,
  cells?: number,
) {
  const formatted =
    ext === "md" || ext === "markdown"
      ? `<article>${md(text)}</article>`
      : ext === "json"
        ? jsonTree(text)
        : ext === "csv"
          ? csvTable(text, cells)
          : null;
  const content = formatted ?? `<pre class="raw">${esc(text)}</pre>`;
  return head(accent) + content + "</html>";
}

/** Wraps a stream of text bytes in the reader page, a piece at a time. */
function rawDocument(accent: string) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  return new TransformStream<Uint8Array, Uint8Array>({
    start: (out) =>
      out.enqueue(encoder.encode(head(accent) + '<pre class="raw">')),
    transform: (bytes, out) =>
      out.enqueue(encoder.encode(esc(decoder.decode(bytes, { stream: true })))),
    flush: (out) =>
      out.enqueue(encoder.encode(esc(decoder.decode()) + "</pre></html>")),
  });
}

function head(accent: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
:root{--ink:#1c1c1c;--muted:#6e6e6e;--line:#e7e7e5;--soft:#f5f5f4;--accent:${/^#[\da-f]{6}$/i.test(accent) ? accent : "#181715"}}
html{background:#fff;color:var(--ink);font:17px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
body{margin:0;padding:clamp(24px,5vw,56px) clamp(20px,5vw,48px)}
article{max-width:42em;margin:auto;overflow-wrap:anywhere}
h1,h2,h3,h4,h5,h6{font-weight:600;letter-spacing:-.015em;line-height:1.15;margin:1.8em 0 .5em;text-wrap:balance}
h1{font-size:2.4em;margin-top:0}h2{font-size:1.65em;padding-top:.6em;border-top:1px solid var(--line)}h3{font-size:1.3em}h4,h5,h6{font-size:1.05em}
p,ul,ol,blockquote,table,pre{margin:0 0 1.1em}
ul,ol{padding-left:1.4em}li{margin:.3em 0}li::marker{color:var(--accent)}
strong{font-weight:650}
blockquote{margin-inline:0;padding:.2em 0 .2em 1.1em;border-left:3px solid var(--accent);color:var(--muted)}
blockquote p{margin:0}
code{font:.86em/1.5 ui-monospace,"SF Mono",Menlo,Consolas,monospace;background:var(--soft);border-radius:5px;padding:.12em .4em}
pre{font-size:14px;line-height:1.6;background:var(--soft);border:1px solid var(--line);border-radius:12px;padding:16px 18px;overflow:auto}
pre code{background:none;padding:0;font-size:14px;line-height:1.6}
.raw{border:0;background:none;padding:0;margin:0;font:14px/1.65 ui-monospace,"SF Mono",Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
hr{border:0;border-top:1px solid var(--line);margin:2.4em 0}
.table{overflow-x:auto;margin:0 0 1.1em}table{border-collapse:collapse;width:100%;font-size:.94em;margin:0}
th,td{overflow-wrap:normal;text-align:left;padding:.55em .9em;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:600;border-bottom:2px solid var(--ink)}
.tree{font:15px/1.8 ui-monospace,monospace;overflow-wrap:anywhere}
.tree details>*:not(summary){margin-left:1.4em}
.tree b{color:var(--accent);font-weight:500}
summary{cursor:pointer}
.csv th{padding:0;background:#f4f1e9;position:sticky;top:0}
.csv td{white-space:pre-wrap}
.csv button{font:inherit;text-align:left;background:none;border:0;cursor:pointer;min-height:44px;min-width:44px;width:100%;padding:.55em .9em}
.csv button:after{content:' ↕';color:var(--accent)}
[aria-sort=ascending] button:after{content:' ↑'}
[aria-sort=descending] button:after{content:' ↓'}
.url{color:var(--muted);font-size:.85em}
u{text-decoration-color:var(--accent);text-underline-offset:3px}
</style>`;
}

// Small linear-time Markdown renderer. Escapes everything and emits only
// attribute-free tags (plus class="url" and class="table"), so no input
// reaches an attribute or a URL.
//
// The text is hostile. Both inline and block parsing run in O(n) time with no
// backtracking regexes and no length caps on emphasis spans.
const inlineSpecial = /[`*_[&<>"']/;
const inlineNoBracket = /[`*_&<>"']/;
const inlineMarkup = /[`*_[]/;

function isSpace(c: number): boolean {
  if (c === 32) return true;
  if (c > 32) {
    if (c < 160) return false;
    return (
      c === 160 ||
      c === 0x1680 ||
      (c >= 0x2000 && c <= 0x200a) ||
      c === 0x2028 ||
      c === 0x2029 ||
      c === 0x202f ||
      c === 0x205f ||
      c === 0x3000 ||
      c === 0xfeff
    );
  }
  return c >= 9 && c <= 13;
}

function isStarOrWord(c: number): boolean {
  return (
    c === 42 ||
    c === 95 ||
    (c >= 48 && c <= 57) ||
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122)
  );
}

function inline(s: string): string {
  if (!inlineSpecial.test(s)) return s;
  const end = s.length;
  let noCloseBracket = false;
  let noMoreTick = false;
  if (end > 256) {
    noCloseBracket = !s.includes("]");
    if (noCloseBracket && !inlineNoBracket.test(s)) return s;
    if (!inlineMarkup.test(s)) return esc(s);
    noMoreTick = !s.includes("`");
    if (noCloseBracket && noMoreTick && !s.includes("*") && !s.includes("_")) {
      return esc(s);
    }
  } else if (!inlineMarkup.test(s)) {
    return esc(s);
  }

  const parts: string[] = [];
  let out = "";
  let last = 0;
  let nextTick = -1;

  // Lazy emphasis openers for the 4 delimiter kinds (** / __ / * / _).
  // pos >= 0: opener still in the uncopied tail [last..i); zero allocations if
  // never closed. slot >= 0: opener materialized at parts[slot] because an
  // inner entity/tag flushed past it.
  let bsPos = -1,
    bsSlot = -1,
    bsEnd = 0;
  let buPos = -1,
    buSlot = -1,
    buEnd = 0;
  let esPos = -1,
    esSlot = -1,
    esEnd = 0;
  let euPos = -1,
    euSlot = -1,
    euEnd = 0;

  const flushTo = (upto: number) => {
    if (bsPos >= 0 || buPos >= 0 || esPos >= 0 || euPos >= 0) {
      for (;;) {
        let minPos = upto;
        let which = 0;
        if (bsPos >= 0 && bsPos < minPos) {
          minPos = bsPos;
          which = 1;
        }
        if (buPos >= 0 && buPos < minPos) {
          minPos = buPos;
          which = 2;
        }
        if (esPos >= 0 && esPos < minPos) {
          minPos = esPos;
          which = 3;
        }
        if (euPos >= 0 && euPos < minPos) {
          minPos = euPos;
          which = 4;
        }
        if (which === 0) break;

        if (minPos > last) out += s.slice(last, minPos);
        if (out.length > 0) {
          parts.push(out);
          out = "";
        }
        const slot = parts.length;
        if (which === 1) {
          parts.push("**");
          bsSlot = slot;
          bsPos = -1;
          last = minPos + 2;
        } else if (which === 2) {
          parts.push("__");
          buSlot = slot;
          buPos = -1;
          last = minPos + 2;
        } else if (which === 3) {
          parts.push("*");
          esSlot = slot;
          esPos = -1;
          last = minPos + 1;
        } else {
          parts.push("_");
          euSlot = slot;
          euPos = -1;
          last = minPos + 1;
        }
      }
    }
    if (upto > last) out += s.slice(last, upto);
  };

  const closeDelim = (
    pos: number,
    slot: number,
    openEnd: number,
    dlen: number,
    openTag: string,
    closeTag: string,
    i: number,
  ) => {
    if (pos >= 0) {
      if (bsPos >= openEnd) bsPos = -1;
      if (buPos >= openEnd) buPos = -1;
      if (esPos >= openEnd) esPos = -1;
      if (euPos >= openEnd) euPos = -1;
      flushTo(pos);
      out += openTag + s.slice(pos + dlen, i) + closeTag;
    } else {
      if (bsSlot > slot) bsSlot = -1;
      if (buSlot > slot) buSlot = -1;
      if (esSlot > slot) esSlot = -1;
      if (euSlot > slot) euSlot = -1;
      bsPos = buPos = esPos = euPos = -1;
      if (i > last) out += s.slice(last, i);
      parts[slot] = openTag;
      out += closeTag;
    }
  };

  for (let i = 0; i < end; ) {
    const c = s.charCodeAt(i);

    if (c === 38 || c === 60 || c === 62 || c === 34 || c === 39) {
      flushTo(i);
      out +=
        c === 38
          ? "&amp;"
          : c === 60
            ? "&lt;"
            : c === 62
              ? "&gt;"
              : c === 34
                ? "&quot;"
                : "&#39;";
      last = ++i;
      continue;
    }

    if (c === 96) {
      if (!noMoreTick && i + 1 < end && s.charCodeAt(i + 1) !== 96) {
        if (nextTick <= i) nextTick = s.indexOf("`", i + 1);
        if (nextTick === -1) {
          noMoreTick = true;
        } else {
          flushTo(i);
          out += "<code>" + esc(s.slice(i + 1, nextTick)) + "</code>";
          i = last = nextTick + 1;
          continue;
        }
      }
      i++;
      continue;
    }

    if (
      !noCloseBracket &&
      (c === 91 || (c === 33 && i + 1 < end && s.charCodeAt(i + 1) === 91))
    ) {
      const bang = c === 33;
      const lb = bang ? i + 1 : i;
      let j = lb + 1;
      for (; j < end; j++) {
        const ch = s.charCodeAt(j);
        if (ch === 91 || ch === 93) break;
      }
      if (j === end) {
        noCloseBracket = true;
      } else if (
        s.charCodeAt(j) === 93 &&
        j + 1 < end &&
        s.charCodeAt(j + 1) === 40
      ) {
        let k = j + 2;
        for (; k < end; k++) {
          const ch = s.charCodeAt(k);
          if (ch === 41 || ch === 91 || isSpace(ch)) break;
        }
        if (k < end && s.charCodeAt(k) === 41) {
          flushTo(i);
          const label = s.slice(lb + 1, j);
          if (bang) {
            out += "<em>" + esc(label) + "</em>";
          } else {
            const url = s.slice(j + 2, k);
            // Frames cannot navigate, so show external addresses as text.
            out += "<u>" + inline(label) + "</u>";
            if (url.startsWith("http:") || url.startsWith("https:")) {
              out += ' <span class="url">' + esc(url) + "</span>";
            }
          }
          i = last = k + 1;
          continue;
        }
      }
      i++;
      continue;
    }

    if (c === 42) {
      const isDouble = i + 1 < end && s.charCodeAt(i + 1) === 42;
      const prevNotSpace = i > 0 && !isSpace(s.charCodeAt(i - 1));

      if (
        isDouble &&
        (esPos >= 0 || esSlot >= 0) &&
        (bsPos >= 0 || bsSlot >= 0) &&
        esEnd > bsEnd &&
        i > esEnd &&
        prevNotSpace &&
        i + 2 < end &&
        s.charCodeAt(i + 2) === 42 &&
        (i + 3 >= end || !isStarOrWord(s.charCodeAt(i + 3)))
      ) {
        const p = esPos,
          sl = esSlot,
          oe = esEnd;
        esPos = esSlot = -1;
        closeDelim(p, sl, oe, 1, "<em>", "</em>", i);
        i = last = i + 1;
        continue;
      }

      if (isDouble) {
        if ((bsPos >= 0 || bsSlot >= 0) && i > bsEnd && prevNotSpace) {
          const p = bsPos,
            sl = bsSlot,
            oe = bsEnd;
          bsPos = bsSlot = -1;
          closeDelim(p, sl, oe, 2, "<strong>", "</strong>", i);
          i = last = i + 2;
          continue;
        }
        if (i + 2 < end && !isSpace(s.charCodeAt(i + 2))) {
          bsPos = i;
          bsSlot = -1;
          bsEnd = i + 2;
        }
        i += 2;
        continue;
      }

      const nextNotSW = i + 1 >= end || !isStarOrWord(s.charCodeAt(i + 1));
      if (
        (esPos >= 0 || esSlot >= 0) &&
        i > esEnd &&
        prevNotSpace &&
        nextNotSW
      ) {
        const p = esPos,
          sl = esSlot,
          oe = esEnd;
        esPos = esSlot = -1;
        closeDelim(p, sl, oe, 1, "<em>", "</em>", i);
        i = last = i + 1;
        continue;
      }
      if (
        (i === 0 || !isStarOrWord(s.charCodeAt(i - 1))) &&
        i + 1 < end &&
        !isSpace(s.charCodeAt(i + 1))
      ) {
        esPos = i;
        esSlot = -1;
        esEnd = i + 1;
      }
      i++;
      continue;
    }

    if (c === 95) {
      const isDouble = i + 1 < end && s.charCodeAt(i + 1) === 95;
      const prevNotSpace = i > 0 && !isSpace(s.charCodeAt(i - 1));

      if (isDouble) {
        if ((buPos >= 0 || buSlot >= 0) && i > buEnd && prevNotSpace) {
          const p = buPos,
            sl = buSlot,
            oe = buEnd;
          buPos = buSlot = -1;
          closeDelim(p, sl, oe, 2, "<strong>", "</strong>", i);
          i = last = i + 2;
          continue;
        }
        if (i + 2 < end && !isSpace(s.charCodeAt(i + 2))) {
          buPos = i;
          buSlot = -1;
          buEnd = i + 2;
        }
        i += 2;
        continue;
      }

      const nextNotSW = i + 1 >= end || !isStarOrWord(s.charCodeAt(i + 1));
      if (
        (euPos >= 0 || euSlot >= 0) &&
        i > euEnd &&
        prevNotSpace &&
        nextNotSW
      ) {
        const p = euPos,
          sl = euSlot,
          oe = euEnd;
        euPos = euSlot = -1;
        closeDelim(p, sl, oe, 1, "<em>", "</em>", i);
        i = last = i + 1;
        continue;
      }
      if (
        (i === 0 || !isStarOrWord(s.charCodeAt(i - 1))) &&
        i + 1 < end &&
        !isSpace(s.charCodeAt(i + 1))
      ) {
        euPos = i;
        euSlot = -1;
        euEnd = i + 1;
      }
      i++;
      continue;
    }

    i++;
  }

  if (last === 0 && parts.length === 0) return s;
  if (last < end) out += s.slice(last);
  if (parts.length === 0) return out;
  if (out.length > 0) parts.push(out);
  return parts.join("");
}

function skipSpaces(s: string, pos: number, end: number): number {
  while (pos < end && isSpace(s.charCodeAt(pos))) pos++;
  return pos;
}

function isRule(s: string, start: number, end: number): boolean {
  const p = skipSpaces(s, start, end);
  if (p >= end) return false;
  const ch = s.charCodeAt(p);
  if (ch !== 45 && ch !== 42 && ch !== 95) return false;
  let count = 1;
  for (let i = p + 1; i < end; i++) {
    const c = s.charCodeAt(i);
    if (c === ch) count++;
    else if (!isSpace(c)) return false;
  }
  return count >= 3;
}

function isFence(s: string, start: number, end: number): boolean {
  const p = skipSpaces(s, start, end);
  return (
    p + 2 < end &&
    s.charCodeAt(p) === 96 &&
    s.charCodeAt(p + 1) === 96 &&
    s.charCodeAt(p + 2) === 96
  );
}

function headingLevel(s: string, start: number, end: number): number {
  let n = 0;
  while (start + n < end && n < 6 && s.charCodeAt(start + n) === 35) n++;
  return n > 0 && start + n < end && isSpace(s.charCodeAt(start + n)) ? n : 0;
}

function matchList(s: string, start: number, end: number): number {
  let p = skipSpaces(s, start, end);
  if (p >= end) return -1;
  const c = s.charCodeAt(p);
  if (c === 45 || c === 42 || c === 43) {
    p++;
  } else if (c >= 48 && c <= 57) {
    while (p < end) {
      const d = s.charCodeAt(p);
      if (d < 48 || d > 57) break;
      p++;
    }
    if (p >= end) return -1;
    const sep = s.charCodeAt(p);
    if (sep !== 46 && sep !== 41) return -1;
    p++;
  } else {
    return -1;
  }
  if (p >= end || !isSpace(s.charCodeAt(p))) return -1;
  return skipSpaces(s, p + 1, end);
}

function isDivider(s: string, start: number, end: number): boolean {
  let p = skipSpaces(s, start, end);
  let e = end;
  while (e > p && isSpace(s.charCodeAt(e - 1))) e--;
  if (p >= e) return false;
  if (s.charCodeAt(p) === 124) p++;
  if (e > p && s.charCodeAt(e - 1) === 124) e--;
  if (p >= e) return false;

  let cols = 0;
  while (p <= e) {
    let sep = s.indexOf("|", p);
    if (sep === -1 || sep > e) sep = e;
    let a = skipSpaces(s, p, sep);
    let b = sep;
    while (b > a && isSpace(s.charCodeAt(b - 1))) b--;
    if (a >= b) return false;
    if (s.charCodeAt(a) === 58) a++;
    if (b > a && s.charCodeAt(b - 1) === 58) b--;
    if (a >= b) return false;
    for (let k = a; k < b; k++) {
      if (s.charCodeAt(k) !== 45) return false;
    }
    cols++;
    if (sep === e) break;
    p = sep + 1;
  }
  return cols > 0;
}

function renderCells(
  s: string,
  start: number,
  end: number,
  tag: string,
): string {
  let p = skipSpaces(s, start, end);
  let e = end;
  while (e > p && isSpace(s.charCodeAt(e - 1))) e--;
  if (p < e && s.charCodeAt(p) === 124) p++;
  if (e > p && s.charCodeAt(e - 1) === 124) e--;

  let out = "<tr>";
  for (;;) {
    let sep = s.indexOf("|", p);
    if (sep === -1 || sep > e) sep = e;
    const a = skipSpaces(s, p, sep);
    let b = sep;
    while (b > a && isSpace(s.charCodeAt(b - 1))) b--;
    out += `<${tag}>${inline(s.slice(a, b))}</${tag}>`;
    if (sep === e) break;
    p = sep + 1;
  }
  return out + "</tr>";
}

function hasPipe(s: string, start: number, end: number): boolean {
  const idx = s.indexOf("|", start);
  return idx !== -1 && idx < end;
}

// Deeper quotes show as text.
const quoteDepth = 8;

export function md(source: string, depth = 0): string {
  const s = source.includes("\r") ? source.replace(/\r\n?/g, "\n") : source;
  const len = s.length;
  const out: string[] = [];

  const nextLineEnd = (pos: number) => {
    const nl = s.indexOf("\n", pos);
    return nl === -1 ? len : nl;
  };

  const startsBlock = (a: number, b: number) => {
    if (headingLevel(s, a, b) > 0) return true;
    const first = skipSpaces(s, a, b);
    if (first >= b) return false;
    const ch = s.charCodeAt(first);
    if (ch === 62) return true;
    if (ch === 96 && isFence(s, first, b)) return true;
    return isRule(s, first, b) || matchList(s, first, b) !== -1;
  };

  let pos = 0;
  while (pos < len) {
    const end = nextLineEnd(pos);
    const first = skipSpaces(s, pos, end);
    if (first === end) {
      pos = end + 1;
      continue;
    }

    if (isFence(s, first, end)) {
      const bodyStart = end + 1;
      let cur = bodyStart;
      let bodyEnd = len;
      while (cur < len) {
        const le = nextLineEnd(cur);
        if (isFence(s, cur, le)) {
          bodyEnd = cur > bodyStart ? cur - 1 : bodyStart;
          pos = le + 1;
          break;
        }
        cur = le + 1;
      }
      if (cur >= len) {
        bodyEnd = len;
        pos = len;
      }
      out.push(
        `<pre><code>${esc(bodyStart <= bodyEnd ? s.slice(bodyStart, bodyEnd) : "")}</code></pre>`,
      );
      continue;
    }

    const h = headingLevel(s, pos, end);
    if (h > 0) {
      const a = skipSpaces(s, pos + h, end);
      let b = end;
      while (b > a && isSpace(s.charCodeAt(b - 1))) b--;
      out.push(`<h${h}>${inline(s.slice(a, b))}</h${h}>`);
      pos = end + 1;
      continue;
    }

    if (isRule(s, first, end)) {
      out.push("<hr>");
      pos = end + 1;
      continue;
    }

    if (s.charCodeAt(first) === 62) {
      const body: string[] = [];
      while (pos < len) {
        const le = nextLineEnd(pos);
        const p = skipSpaces(s, pos, le);
        if (p >= le || s.charCodeAt(p) !== 62) break;
        const after = p + 1 < le && s.charCodeAt(p + 1) === 32 ? p + 2 : p + 1;
        body.push(s.slice(after, le));
        pos = le + 1;
      }
      const joined = body.join("\n");
      out.push(
        `<blockquote>${depth < quoteDepth ? md(joined, depth + 1) : `<p>${esc(joined)}</p>`}</blockquote>`,
      );
      continue;
    }

    if (hasPipe(s, first, end) && end + 1 < len) {
      const nextStart = end + 1;
      const nextEnd = nextLineEnd(nextStart);
      if (isDivider(s, nextStart, nextEnd)) {
        const head = renderCells(s, first, end, "th");
        const rows: string[] = [];
        pos = nextEnd + 1;
        while (pos < len) {
          const le = nextLineEnd(pos);
          if (!hasPipe(s, pos, le)) break;
          rows.push(renderCells(s, pos, le, "td"));
          pos = le + 1;
        }
        out.push(
          `<div class="table"><table><thead>${head}</thead><tbody>${rows.join("")}</tbody></table></div>`,
        );
        continue;
      }
    }

    const listStart = matchList(s, first, end);
    if (listStart !== -1) {
      const c = s.charCodeAt(first);
      const tag = c >= 48 && c <= 57 ? "ol" : "ul";
      const items: string[] = [s.slice(listStart, end)];
      pos = end + 1;
      while (pos < len) {
        const le = nextLineEnd(pos);
        const ls = matchList(s, pos, le);
        if (ls !== -1) {
          items.push(s.slice(ls, le));
          pos = le + 1;
        } else if (
          pos < le &&
          isSpace(s.charCodeAt(pos)) &&
          skipSpaces(s, pos, le) < le
        ) {
          items[items.length - 1] += " " + s.slice(pos, le).trim();
          pos = le + 1;
        } else {
          break;
        }
      }
      let listHtml = `<${tag}>`;
      for (let idx = 0; idx < items.length; idx++) {
        listHtml += "<li>" + inline(items[idx]) + "</li>";
      }
      listHtml += `</${tag}>`;
      out.push(listHtml);
      continue;
    }

    const body: string[] = [];
    while (pos < len) {
      const le = nextLineEnd(pos);
      const a = skipSpaces(s, pos, le);
      if (a === le || startsBlock(pos, le)) break;
      let b = le;
      while (b > a && isSpace(s.charCodeAt(b - 1))) b--;
      body.push(s.slice(a, b));
      pos = le + 1;
    }
    if (!body.length) {
      const le = nextLineEnd(pos);
      body.push(s.slice(pos, le).trim());
      pos = le + 1;
    }
    out.push(`<p>${inline(body.join(" "))}</p>`);
  }

  return out.join("\n");
}
