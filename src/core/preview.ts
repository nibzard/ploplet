import { csvTable, jsonTree } from "./readers";
import { escape as esc } from "./ui";
export const frame = (src: string) =>
  `<iframe title="Published content" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${src}"></iframe>`;

/**
 * Decodes text bytes: respects UTF-16/UTF-8 BOMs, tries strict UTF-8, and
 * falls back to Windows-1252 (common for Excel CSV exports). When `truncated`
 * is true, trims a partial trailing UTF-8 sequence before strict validation.
 */
export function decodeText(
  input: ArrayBuffer | Uint8Array,
  truncated = false,
): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe)
      return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff)
      return new TextDecoder("utf-16be").decode(bytes);
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  )
    return new TextDecoder("utf-8").decode(bytes);
  let sample = bytes;
  if (truncated && sample.length > 0) {
    let end = sample.length;
    const floor = Math.max(0, end - 4);
    while (end > floor && (sample[end - 1] & 0xc0) === 0x80) end--;
    if (end > 0 && sample[end - 1] >= 0xc0) end--;
    sample = sample.subarray(0, end);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(sample);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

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
  // An own property only: `constructor` and `__proto__` are file names too.
  const type = Object.hasOwn(types, ext) ? types[ext] : "text/plain";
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
    : html && dest === "iframe"
      ? file.size > formattedBytes
        ? file.body.pipeThrough(appendHtmlTheme())
        : injectHtmlTheme(await file.text())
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
:root{color-scheme:light dark}
html{background:light-dark(#FBF8F2,#0E0D0C);color:light-dark(#1C1C1C,#F4EFE6);font:17px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
body{margin:0;padding:clamp(24px,6vw,56px)}
main{max-width:34em}
h1{font-size:1.45em;font-weight:600;letter-spacing:-.015em;margin:0 0 .6em}
code{font:.88em ui-monospace,"SF Mono",Menlo,Consolas,monospace;background:light-dark(#EAE3D7,#1D1B19);border-radius:4px;padding:.1em .35em;overflow-wrap:anywhere}
p{margin:0 0 1em}
.muted{color:light-dark(#5F5A52,#A6A097)}
a{color:light-dark(#181715,#F4EFE6);text-underline-offset:3px}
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
  title = "Document",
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
  return head(accent, title) + "<main>" + content + "</main></html>";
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

const readerThemeScript = `<script>(()=>{const root=document.documentElement;const apply=d=>{if(!d)return;const t=d.theme==='light'||d.theme==='system'?d.theme:'dark';if(t==='dark')delete root.dataset.theme;else root.dataset.theme=t};addEventListener('message',e=>{if(e.source===parent&&e.data?.type==='letware:theme')apply(e.data)});try{parent.postMessage({type:'letware:theme-request'},'*')}catch{}})();</script>`;

const htmlThemeBridge = `<style id="letware-theme-css">html[data-letware-invert]{filter:invert(.92) hue-rotate(180deg);background:#fff;min-height:100%}html[data-letware-invert] img,html[data-letware-invert] video,html[data-letware-invert] picture,html[data-letware-invert] canvas{filter:invert(1) hue-rotate(180deg)}html[data-letware-invert] picture img{filter:none}</style><script id="letware-theme-js">(()=>{const root=document.documentElement;let nativeScheme=null,last=null;const lum=c=>{if(!c||c==='transparent')return null;let m=c.match(/^rgba?\\((\\d+(?:\\.\\d+)?)[,\\s]+(\\d+(?:\\.\\d+)?)[,\\s]+(\\d+(?:\\.\\d+)?)(?:[,/\\s]+(\\d+(?:\\.\\d+)?))?\\)/);if(m){if(m[4]!==undefined&&+m[4]===0)return null;return(0.2126*+m[1]+0.7152*+m[2]+0.0722*+m[3])/255}m=c.match(/^(?:oklab|oklch)\\((\\d+(?:\\.\\d+)?)(%?)/);if(m)return m[2]?+m[1]/100:+m[1];m=c.match(/^color\\(srgb\\s+(\\d+(?:\\.\\d+)?)\\s+(\\d+(?:\\.\\d+)?)\\s+(\\d+(?:\\.\\d+)?)(?:\\s*\\/\\s*(\\d+(?:\\.\\d+)?))?/);if(m){if(m[4]!==undefined&&+m[4]===0)return null;return 0.2126*+m[1]+0.7152*+m[2]+0.0722*+m[3]}return null};const detectNative=()=>{if(nativeScheme!==null)return nativeScheme;const cs=getComputedStyle(root).colorScheme||'';const meta=document.querySelector('meta[name="color-scheme"]')?.content||'';const both=s=>/\\blight\\b/.test(s)&&/\\bdark\\b/.test(s);nativeScheme=both(cs)||both(meta);return nativeScheme};const apply=d=>{last=d;if(!d)return;const t=d.theme==='light'||d.theme==='system'?d.theme:'dark';const r=d.resolved==='light'?'light':'dark';root.dataset.letwareTheme=r;if(document.readyState==='loading')return;if(detectNative())root.style.colorScheme=t==='system'?'light dark':t;root.removeAttribute('data-letware-invert');if(r==='dark'&&!root.hasAttribute('data-no-invert')){const bg=lum(document.body&&getComputedStyle(document.body).backgroundColor)??lum(getComputedStyle(root).backgroundColor);const darkScheme=/\\bdark\\b/.test(getComputedStyle(root).colorScheme||'');const light=bg===null?!darkScheme:bg>0.5;if(light)root.setAttribute('data-letware-invert','')}dispatchEvent(new CustomEvent('letware:theme',{detail:{theme:t,resolved:r}}))};addEventListener('message',e=>{if(e.source===parent&&e.data?.type==='letware:theme')apply(e.data)});document.addEventListener('DOMContentLoaded',()=>{if(last)apply(last)});try{parent.postMessage({type:'letware:theme-request'},'*')}catch{}})();</script>`;

/** Inserts the viewer theme bridge into an HTML document served to an iframe. */
export function injectHtmlTheme(html: string) {
  const headClose = /<\/head>/i.exec(html);
  if (headClose)
    return (
      html.slice(0, headClose.index) +
      htmlThemeBridge +
      html.slice(headClose.index)
    );
  const bodyClose = /<\/body>/i.exec(html);
  if (bodyClose)
    return (
      html.slice(0, bodyClose.index) +
      htmlThemeBridge +
      html.slice(bodyClose.index)
    );
  return html + htmlThemeBridge;
}

function appendHtmlTheme() {
  const encoder = new TextEncoder();
  return new TransformStream<Uint8Array, Uint8Array>({
    flush: (out) => out.enqueue(encoder.encode(htmlThemeBridge)),
  });
}

function head(accent: string, title = "Document") {
  const safeAccent = /^#[\da-f]{6}$/i.test(accent) ? accent : "#181715";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>
:root{color-scheme:dark;--bg:light-dark(#FBF8F2,#0E0D0C);--ink:light-dark(#1C1C1C,#F4EFE6);--muted:light-dark(#5F5A52,#A6A097);--line:light-dark(#DAD2C4,#2A2724);--soft:light-dark(#EAE3D7,#1D1B19);--th:light-dark(#F4F1E9,#161514);--accent:light-dark(${safeAccent},color-mix(in oklab,${safeAccent} 62%,white))}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=system]{color-scheme:light dark}
html{background:var(--bg);color:var(--ink);font:17px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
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
.csv th{padding:0;background:var(--th);position:sticky;top:0}
.csv td{white-space:pre-wrap}
.csv button{font:inherit;color:inherit;text-align:left;background:none;border:0;cursor:pointer;min-height:44px;min-width:44px;width:100%;padding:.55em .9em}
.csv button:after{content:' ↕';color:var(--accent)}
[aria-sort=ascending] button:after{content:' ↑'}
[aria-sort=descending] button:after{content:' ↓'}
.url{color:var(--muted);font-size:.85em}
u{text-decoration-color:var(--accent);text-underline-offset:3px}
</style>${readerThemeScript}`;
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

  // Lazy emphasis openers for the 4 delimiter kinds: 0=**, 1=__, 2=*, 3=_.
  // pos[d] >= 0: opener still in uncopied tail; slot[d] >= 0: materialized in parts.
  const delims = ["**", "__", "*", "_"];
  const pos = [-1, -1, -1, -1];
  const slot = [-1, -1, -1, -1];
  const openEnd = [0, 0, 0, 0];

  const flushTo = (upto: number) => {
    if (pos[0] >= 0 || pos[1] >= 0 || pos[2] >= 0 || pos[3] >= 0) {
      for (;;) {
        let min = upto,
          w = -1;
        for (let d = 0; d < 4; d++)
          if (pos[d] >= 0 && pos[d] < min) {
            min = pos[d];
            w = d;
          }
        if (w < 0) break;
        if (min > last) out += s.slice(last, min);
        if (out.length) {
          parts.push(out);
          out = "";
        }
        slot[w] = parts.length;
        parts.push(delims[w]);
        pos[w] = -1;
        last = min + delims[w].length;
      }
    }
    if (upto > last) out += s.slice(last, upto);
  };

  const closeDelim = (
    w: number,
    openTag: string,
    closeTag: string,
    i: number,
  ) => {
    const p = pos[w],
      sl = slot[w],
      oe = openEnd[w];
    pos[w] = slot[w] = -1;
    if (p >= 0) {
      for (let d = 0; d < 4; d++) if (pos[d] >= oe) pos[d] = -1;
      flushTo(p);
      out += openTag + s.slice(oe, i) + closeTag;
    } else {
      for (let d = 0; d < 4; d++) {
        if (slot[d] > sl) slot[d] = -1;
        pos[d] = -1;
      }
      if (i > last) out += s.slice(last, i);
      parts[sl] = openTag;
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

    if (c === 42 || c === 95) {
      const isStar = c === 42;
      const dbl = isStar ? 0 : 1;
      const sng = isStar ? 2 : 3;
      const isDouble = i + 1 < end && s.charCodeAt(i + 1) === c;
      const prevNotSpace = i > 0 && !isSpace(s.charCodeAt(i - 1));

      if (
        isStar &&
        isDouble &&
        (pos[2] >= 0 || slot[2] >= 0) &&
        (pos[0] >= 0 || slot[0] >= 0) &&
        openEnd[2] > openEnd[0] &&
        i > openEnd[2] &&
        prevNotSpace &&
        i + 2 < end &&
        s.charCodeAt(i + 2) === 42 &&
        (i + 3 >= end || !isStarOrWord(s.charCodeAt(i + 3)))
      ) {
        closeDelim(2, "<em>", "</em>", i);
        i = last = i + 1;
        continue;
      }

      if (isDouble) {
        if ((pos[dbl] >= 0 || slot[dbl] >= 0) && i > openEnd[dbl] && prevNotSpace) {
          closeDelim(dbl, "<strong>", "</strong>", i);
          i = last = i + 2;
          continue;
        }
        if (i + 2 < end && !isSpace(s.charCodeAt(i + 2))) {
          pos[dbl] = i;
          slot[dbl] = -1;
          openEnd[dbl] = i + 2;
        }
        i += 2;
        continue;
      }

      const nextNotSW = i + 1 >= end || !isStarOrWord(s.charCodeAt(i + 1));
      if ((pos[sng] >= 0 || slot[sng] >= 0) && i > openEnd[sng] && prevNotSpace && nextNotSW) {
        closeDelim(sng, "<em>", "</em>", i);
        i = last = i + 1;
        continue;
      }
      if (
        (i === 0 || !isStarOrWord(s.charCodeAt(i - 1))) &&
        i + 1 < end &&
        !isSpace(s.charCodeAt(i + 1))
      ) {
        pos[sng] = i;
        slot[sng] = -1;
        openEnd[sng] = i + 1;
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
