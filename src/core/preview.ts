import { csvTable, jsonTree } from "./readers";
export const frame = (src: string) =>
  `<iframe title="Published content" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${src}"></iframe>`;

export function serve(
  bytes: ArrayBuffer,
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
  if (dest === "document" || (html && dest !== "iframe"))
    return new Response(null, { status: 404 });
  // Text shown as the page itself gets a reader document instead of
  // browser-default monospace. Subresources keep their raw bytes.
  const reader = !html && dest === "iframe";
  const policy = html
    ? `sandbox allow-scripts; script-src 'unsafe-inline' ${base}; style-src 'unsafe-inline' ${base}; img-src data: ${base}; media-src ${base}`
    : reader
      ? "sandbox allow-scripts; script-src 'unsafe-inline'; style-src 'unsafe-inline'"
      : "sandbox";
  const body = reader
    ? document(new TextDecoder().decode(bytes), ext, accent)
    : bytes;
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

const esc = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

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

function document(text: string, ext: string, accent: string) {
  const formatted =
    ext === "md" || ext === "markdown"
      ? `<article>${md(text)}</article>`
      : ext === "json"
        ? jsonTree(text)
        : ext === "csv"
          ? csvTable(text)
          : null;
  const content = formatted ?? `<pre class="raw">${esc(text)}</pre>`;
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
</style>${content}</html>`;
}

// Small Markdown renderer. Escapes everything first, then emits only
// attribute-free tags, so no input reaches an attribute or a URL.
function inline(text: string): string {
  return text
    .split(/(`[^`]+`|!?\[[^\]]*\]\([^)\s]*\))/)
    .map((part, i) => {
      if (i % 2 === 0)
        return esc(part)
          .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "<strong>$2</strong>")
          .replace(
            /(^|[^*\w])[*_](?=\S)(.+?)(?<=\S)[*_](?![*\w])/g,
            "$1<em>$2</em>",
          );
      if (part[0] === "`") return `<code>${esc(part.slice(1, -1))}</code>`;
      const [, bang, label, url] = part.match(/^(!?)\[(.*)\]\((.*)\)$/)!;
      if (bang) return `<em>${esc(label)}</em>`;
      // Frames cannot navigate, so show external addresses as text.
      return `<u>${inline(label)}</u>${/^https?:/.test(url) ? ` <span class="url">${esc(url)}</span>` : ""}`;
    })
    .join("");
}

const listItem = /^\s*([-*+]|\d+[.)])\s+(.*)$/;
const rule = /^\s*([-*_])(\s*\1){2,}\s*$/;
const divider = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => inline(c.trim()));

export function md(source: string): string {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  const starts = (l: string) =>
    /^(#{1,6}\s|\s*```|\s*>)/.test(l) || rule.test(l) || listItem.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
    } else if (/^\s*```/.test(line)) {
      const body: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++)
        body.push(lines[i]);
      i++;
      out.push(`<pre><code>${esc(body.join("\n"))}</code></pre>`);
    } else if (/^#{1,6}\s/.test(line)) {
      const n = line.match(/^#+/)![0].length;
      out.push(`<h${n}>${inline(line.slice(n).trim())}</h${n}>`);
      i++;
    } else if (rule.test(line)) {
      out.push("<hr>");
      i++;
    } else if (/^\s*>/.test(line)) {
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++)
        body.push(lines[i].replace(/^\s*> ?/, ""));
      out.push(`<blockquote>${md(body.join("\n"))}</blockquote>`);
    } else if (line.includes("|") && divider.test(lines[i + 1] ?? "")) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes("|"); i++)
        rows.push(cells(lines[i]));
      out.push(
        `<div class="table"><table><thead><tr>${head.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`,
      );
    } else if (listItem.test(line)) {
      const tag = /^\s*\d/.test(line) ? "ol" : "ul";
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const m = lines[i].match(listItem);
        if (m) items.push(m[2]);
        else if (/^\s+\S/.test(lines[i]) && items.length)
          items[items.length - 1] += " " + lines[i].trim();
        else break;
      }
      out.push(
        `<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`,
      );
    } else {
      const body: string[] = [];
      for (; i < lines.length && lines[i].trim() && !starts(lines[i]); i++)
        body.push(lines[i].trim());
      if (!body.length) body.push(lines[i++].trim());
      out.push(`<p>${inline(body.join(" "))}</p>`);
    }
  }
  return out.join("\n");
}
