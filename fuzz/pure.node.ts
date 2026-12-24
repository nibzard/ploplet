// ABOUTME: Random test of the pure functions of the Worker, in Node. Each
// ABOUTME: function must answer, never throw, and keep to its own rules.
import { error, title } from "../src/core/ax";
import { hash, hmac, matches, network } from "../src/core/auth";
import { newName, newSlug } from "../src/core/links";
import { mediaPage, mediaType } from "../src/core/media";
import { rpc } from "../src/core/mcp";
import { csvTable, jsonTree } from "../src/core/readers";
import { decodeText, md, readerPage } from "../src/core/preview";
import { program, snapshot, validPath } from "../src/core/r2";
import {
  search,
  searchMeta,
  searchResults,
  sections,
  withSearch,
} from "../src/core/search";
import { linkSeal, sealable } from "../src/core/seal";
import { escape, page } from "../src/core/ui";
import { brand } from "../src/brand";
import { expect, test } from "vitest";
import * as g from "./gen";

declare const __FUZZ__: { seed: number; count: number };
const { seed, count } = __FUZZ__;

const found = new Map<string, string>();
/** Keeps the first sample of a finding, and prints it. */
function record(key: string, sample: () => string) {
  if (found.has(key)) return;
  const text = sample();
  found.set(key, text);
  console.log(`FINDING ${key}\n  ${text.replaceAll("\n", "\n  ")}`);
}
/** Text for a report: escapes show, and long text is cut. */
const show = (value: unknown, max = 160) => {
  const text =
    typeof value === "string"
      ? value
      : (JSON.stringify(value) ?? String(value));
  return JSON.stringify(text.length > max ? text.slice(0, max) + "…" : text);
};
const stack = (e: unknown) =>
  String((e as Error)?.stack ?? e)
    .split("\n")
    .slice(0, 3)
    .join(" | ");
/** The result of a call. A throw is a finding with the name `what`. */
function stays<T>(
  what: string,
  input: () => string,
  run: () => T,
): T | undefined {
  try {
    return run();
  } catch (e) {
    record(`${what} throws`, () => `${stack(e)}\ninput ${input()}`);
    return undefined;
  }
}
async function staysAsync<T>(
  what: string,
  input: () => string,
  run: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await run();
  } catch (e) {
    record(`${what} throws`, () => `${stack(e)}\ninput ${input()}`);
    return undefined;
  }
}
const lone = /[\ud800-\udfff]/u;
/** The two characters that no XML document may hold. */
const outsideXml = /[\ufffe\uffff]/u;
const checks: [string, () => Promise<void>][] = [];

// ---- Address, title, path ------------------------------------------------ //

checks.push([
  "network",
  async () => {
    const kind = g.rnd();
    const ip =
      kind < 0.4
        ? g.pick(g.ips)
        : kind < 0.7
          ? Array.from({ length: g.int(1, 12) }, () =>
              g.pick(["1", "0", "db8", "a", "ffff", "", "1.2.3.4"]),
            ).join(g.pick([":", ":", "::"]))
          : g.str();
    const key = stays(
      "network",
      () => show(ip),
      () => network(ip),
    );
    if (key !== undefined && typeof key !== "string")
      record("network answer type", () => `${typeof key} for ${show(ip)}`);
  },
]);

const longTitles = [
  "x".repeat(119) + "😀",
  "x".repeat(120) + "y",
  "😀".repeat(61),
  "a".repeat(121),
  "e\u0301".repeat(125),
  ("a" + g.pick(g.weird)).repeat(130),
];
checks.push([
  "title",
  async () => {
    const r = g.rnd();
    let input: unknown =
      r < 0.35
        ? g.str()
        : r < 0.6
          ? g.pick(g.weird)
          : r < 0.8
            ? g.text(400)
            : g.pick(longTitles);
    if (typeof input === "string" && g.chance(0.5))
      input = input.slice(0, g.int(0, input.length));
    if (g.chance(0.1))
      input = g.pick([undefined, null, 0, 5, [], ["a"], { length: 2 }, true]);
    const fallback = g.chance(0.2)
      ? ""
      : g.pick(["index.html", "a.md", g.str()]);
    const name = stays(
      "title",
      () => show(input),
      () => title(input, fallback),
    );
    if (typeof name !== "string") return;
    const at = () =>
      `input ${show(input)} fallback ${show(fallback)}\nanswer ${show(name)}`;
    if (lone.test(name)) record("title keeps a lone surrogate", at);
    if (outsideXml.test(name))
      record("title keeps a character outside XML", at);
    if (name === fallback) return;
    if (name.length > 120) record("title is too long", at);
    if (/\s/.test(name.at(-1) ?? "")) record("title ends with a space", at);
    // A second pass changes nothing.
    if (title(name, fallback) !== name) record("title is not stable", at);
  },
]);

const oddPaths = [
  ".",
  "..",
  "a/./b",
  "a/../b",
  "../x",
  "/a",
  "a/",
  "//a",
  "a//b",
  "",
  "a\\b",
  "a?b",
  "a#b",
  "a%b",
  "a\u0000b",
  "a\u200bb",
  "a\ud800b",
  "\ud83d\ude00".repeat(64),
  "a\ufffeb",
  "a\uffffb",
  "a\ufdd0b",
  "x".repeat(512),
  "x".repeat(513),
  "é".repeat(260),
  "e\u0301.md",
];
checks.push([
  "path",
  async () => {
    const path =
      g.rnd() < 0.5 ? g.fileName() : g.chance(0.5) ? g.pick(oddPaths) : g.str();
    const at = () => `path ${show(path)}`;
    const valid = stays("valid path", at, () => validPath(path));
    stays("program", at, () => program(path));
    if (!valid) return;
    let encodable = true;
    try {
      encodeURIComponent(path);
    } catch {
      encodable = false;
    }
    if (!encodable) record("valid path is not encodable", at);
    if (lone.test(path)) record("valid path keeps a lone surrogate", at);
  },
]);

// ---- Publish file map ---------------------------------------------------- //

checks.push([
  "snapshot",
  async () => {
    const body = () => {
      const r = g.rnd();
      if (r < 0.3) return g.text(100);
      if (r < 0.45) return { base64: g.b64(g.bytes(g.int(0, 40))) };
      if (r < 0.55) return { sha256: g.hex64(), size: g.int(0, 1000) };
      return g.pick([
        null,
        5,
        [],
        {},
        { base64: "!!!" },
        { base64: "" },
        { sha256: "zz", size: -1 },
        { sha256: g.hex64(), size: "5" },
        { sha256: g.hex64(), size: 1.5 },
        { base64: g.b64(g.bytes(5)), sha256: g.hex64(), size: 5 },
        { sha256: g.hex64().toUpperCase(), size: 5 },
      ]);
    };
    const files = Object.fromEntries(
      Array.from({ length: g.int(0, 6) }, () => [g.fileName(), body()]),
    );
    const at = () => `files ${show(files, 300)}`;
    const data = await staysAsync("snapshot", at, () => snapshot(files));
    if (!data || "error" in data) return;
    const want = data.assets.reduce((sum, a) => sum + a.size, 0);
    if (data.total !== want) record("snapshot total", at);
    if (data.assets.length !== Object.keys(files).length)
      record("snapshot file count", at);
    // Files with the same bytes share one body.
    const staged = new Set(data.staged.map((a) => a.path));
    const inline = new Set(
      data.assets.filter((a) => !staged.has(a.path)).map((a) => a.digest),
    );
    if (data.bodies.size !== inline.size) record("snapshot body count", at);
    for (const [digest, bytes] of data.bodies)
      if ((await hash(bytes)) !== digest || bytes.length > 30720)
        record("snapshot body", at);
    for (const a of data.assets)
      if (!validPath(a.path)) record("snapshot accepts an invalid path", at);
  },
]);

// ---- File readers -------------------------------------------------------- //

const nested = (depth: number) =>
  JSON.parse("[".repeat(depth) + "]".repeat(depth));
checks.push([
  "rpc",
  async () => {
    const r = g.rnd();
    const junk = g.junk(1);
    const rest =
      junk && typeof junk === "object" && !Array.isArray(junk)
        ? Object.fromEntries(Object.entries(junk))
        : {};
    const body: Record<string, unknown> =
      r < 0.2
        ? {
            jsonrpc: "2.0",
            id: nested(g.pick([10, 100, 1000, 5000, 50000])),
            method: "ping",
          }
        : r < 0.4
          ? { jsonrpc: "2.0", method: "ping", params: g.junk(2), id: g.junk(1) }
          : { ...rest, jsonrpc: "2.0" };
    const at = () => `body ${show(body, 200)}`;
    const res = await staysAsync("rpc", at, () => rpc(body, "ploplet", []));
    if (res && res.status !== 200 && res.status !== 202)
      record("rpc status", () => `${res.status} for ${at()}`);
  },
]);

const exts = [
  "md",
  "markdown",
  "json",
  "csv",
  "txt",
  "html",
  "",
  "MD",
  "m",
  "csv ",
  "x.csv",
  "bin",
];
checks.push([
  "reader page",
  async () => {
    const text = g.chance(0.8)
      ? g.text(6000)
      : g.pick(["", "\ud800", "\u0000", "a".repeat(70000)]);
    const ext = g.pick(exts);
    const at = () => `ext ${show(ext)} text ${show(text, 200)}`;
    const html = stays("reader page", at, () =>
      readerPage(text, ext, brand.accent),
    );
    if (html !== undefined && !html.endsWith("</html>"))
      record("reader page end", at);
  },
]);

checks.push([
  "table and tree",
  async () => {
    const r = g.rnd();
    const text =
      r < 0.4
        ? g.text(6000)
        : r < 0.6
          ? Array.from(
              { length: g.int(1, 60) },
              () =>
                `${g.pick(["a", "", '"b"', '"c,d"', "e;f"])},${g.pick(["1", "", "2", "3"])}${g.pick(["\n", "\r\n", "\r"])}`,
            ).join("")
          : r < 0.8
            ? JSON.stringify(g.junk(2))
            : `{"a":`.repeat(g.int(0, 60)) + "1" + "}".repeat(g.int(0, 60));
    const at = () => `text ${show(text, 200)}`;
    const table = stays("csv table", at, () =>
      csvTable(text, g.chance(0.8) ? 5000 : g.int(-2, 6)),
    );
    if (typeof table === "string") {
      const th = table.split("<th>").length - 1;
      const td = table.split("<td>").length - 1;
      if (!th || td % th)
        record(
          "csv table cells",
          () => `${th} head cells and ${td} cells\n${at()}`,
        );
    }
    const tree = stays("json tree", at, () => jsonTree(text));
    if (tree !== null && typeof tree !== "string")
      record("json tree answer type", at);
  },
]);

checks.push([
  "decode text",
  async () => {
    const r = g.rnd();
    let bytes: Uint8Array =
      r < 0.4
        ? g.bytes(g.int(0, 200))
        : r < 0.6
          ? g.oddBytes()
          : g.bytes(g.int(0, 400));
    if (g.chance(0.4)) {
      const bom = g.pick([
        [0xff, 0xfe],
        [0xfe, 0xff],
        [0xef, 0xbb, 0xbf],
        [0xff],
        [0xef, 0xbb],
      ]);
      bytes = Uint8Array.from([...bom, ...bytes]);
    }
    const cut = g.chance(0.5);
    const at = () =>
      `${bytes.length} bytes ${show(Array.from(bytes.slice(0, 24)))} cut ${cut}`;
    const text = stays("decode text", at, () => decodeText(bytes, cut));
    if (text !== undefined && text.length > bytes.length * 2 + 4)
      record(
        "decode text length",
        () => `${text.length} characters for ${at()}`,
      );
  },
]);

// ---- Markdown ------------------------------------------------------------ //

checks.push([
  "markdown",
  async () => {
    const r = g.rnd();
    const source =
      r < 0.5
        ? g.text(20000)
        : r < 0.7
          ? "> ".repeat(g.int(1, 400)) + g.pick(["x", "", "> q\n\n- a"])
          : r < 0.85
            ? Array.from(
                { length: g.int(1, 200) },
                () => `${" ".repeat(g.int(0, 30))}${g.pick(g.markup)}`,
              ).join("\n")
            : ("|a|b|\n" + "-|-|-\n" + "|[x](y)|`|").repeat(g.int(1, 300));
    const at = () => `source ${show(source, 200)}`;
    const html = stays("markdown", at, () => md(source));
    if (html !== undefined && typeof html !== "string")
      record("markdown answer type", at);
  },
]);

// ---- Search -------------------------------------------------------------- //

checks.push([
  "search",
  async () => {
    const url = "https://example.com/docs/" + g.slug();
    // A heading at the end of a document has no newline after it.
    const heading = g.pick(["ab", "Setup", g.str()]).replace(/\n/g, " ");
    const final = g.chance(0.3);
    const doc = final
      ? `# ${g.str()}\n\nintro\n## ${heading}`
      : g.chance(0.5)
        ? `---\ntitle: x\n---\n# ${g.str()}\n${g.text(400)}`
        : g.text(3000);
    const at = () => `document ${show(doc, 200)}`;
    const all = stays("sections", at, () => sections(url, doc));
    if (!all) return;
    if (final && heading) {
      const name = doc.match(/^# (.+)/)?.[1] ?? url;
      const part = all.find(
        (section) => section.title === `${name}: ${heading}`,
      );
      if (!part)
        record(
          "sections loses a final heading",
          () => `want the title ${show(`${name}: ${heading}`)}\n${at()}`,
        );
      else if (part.text !== "")
        record("sections adds text to a final heading", at);
    }
    for (const section of all) {
      if (typeof section.title !== "string" || typeof section.text !== "string")
        record("sections field type", at);
      if (section.url !== url) record("sections address", at);
    }
    const query = g.chance(0.7)
      ? g.str()
      : g.pick(heading.split(" ") || ["ab"]);
    const max = g.chance(0.8) ? 5 : g.int(-2, 50);
    const hits = stays(
      "search",
      () => `query ${show(query)} max ${max}\n${at()}`,
      () => search(all, query, max),
    );
    // The Worker always calls with the default maximum.
    if (
      hits &&
      ((max >= 0 && hits.length > max) ||
        hits.some((section) => !all.includes(section)))
    )
      record("search answer set", () => `query ${show(query)} max ${max}`);
    const withBlock = stays("with search", at, () => withSearch(url, doc));
    // A front matter that never closes takes no block.
    const closed = !doc.startsWith("---\n") || doc.includes("\n---\n");
    if (
      closed &&
      withBlock !== undefined &&
      !withBlock.includes(`endpoint: "${url}/.well-known/search?q={query}"`)
    )
      record("with search block", at);
    stays("search meta", at, () => searchMeta(url));
    const res = stays("search results", at, () =>
      searchResults(hits ?? [], "none"),
    );
    await res?.text();
  },
]);

// ---- Pages and marks ----------------------------------------------------- //

checks.push([
  "page",
  async () => {
    // A marker makes each value unique, so the page constants and the
    // markup fields can not hold it.
    const text = () =>
      g.chance(0.7) ? `\uE000${g.slug()}\uE001${g.str()}\uE002` : undefined;
    const options = {
      title: text(),
      description: text(),
      socialTitle: text(),
      socialImage: text(),
      canonical: text(),
      alternate: text(),
      style: text(),
      script: text(),
      module: text(),
      nav: text(),
      frames: g.chance(0.5) ? "" : "https://preview.example.com",
      body: g.chance(0.8) ? g.text(2000) : String(g.pick(g.markup).repeat(50)),
      meta: g.chance(0.5)
        ? Object.fromEntries(
            Array.from({ length: g.int(0, 4) }, () => [g.str(), g.str()]),
          )
        : undefined,
      status: g.chance(0.8) ? undefined : g.pick([200, 404, 500]),
    };
    const at = () => `options ${show(options, 300)}`;
    const res = stays("page", at, () => page(brand, options));
    const html = (await res?.text()) ?? "";
    if (res && !html.startsWith("<!doctype html>")) record("page start", at);
    // Each text that goes into a tag is escaped, so the page holds its
    // escaped form. The body, the style and the script are markup.
    const esc = (text: string) =>
      text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
    for (const name of [
      "title",
      "description",
      "socialTitle",
      "socialImage",
      "canonical",
      "alternate",
      "module",
    ] as const) {
      const raw = options[name];
      if (typeof raw !== "string" || !raw || !/[&<>"']/.test(raw)) continue;
      // A page with a social title shows a fixed description.
      if (name === "description" && options.socialTitle) continue;
      // The page travels as UTF-8, which changes a lone surrogate.
      const value = raw.toWellFormed();
      const want = esc(value);
      if (!html.includes(want))
        record(
          "page loses the escaped text",
          () => `${name} ${show(value)}\n${at()}`,
        );
      else if (!want.includes(value) && html.includes(value))
        record(
          "page does not escape a text",
          () => `${name} ${show(value)}\n${at()}`,
        );
    }
  },
]);

checks.push([
  "link and media",
  async () => {
    const slug = g.chance(0.5) ? g.slug() : g.str();
    const at = () => `slug ${show(slug)}`;
    const can = stays("sealable", at, () => sealable(slug));
    if (typeof can !== "boolean") record("sealable answer type", at);
    const seal = stays("link seal", at, () => linkSeal(slug));
    if (seal) {
      if (
        !seal.startsWith("<svg") ||
        !seal.endsWith("</svg>") ||
        seal.includes("NaN")
      )
        record("link seal markup", () => `${show(seal, 200)}\n${at()}`);
    } else if (can) record("link seal of a sealable slug", at);
    const path = g.chance(0.5) ? g.fileName() : g.str();
    const type = stays(
      "media type",
      () => show(path),
      () => mediaType(path),
    );
    if (type !== undefined && !/^[a-z]+\/[a-z0-9.+-]+$/.test(type))
      record("media type form", () => `${show(type)} for ${show(path)}`);
    if (type) {
      const sheet = stays(
        "media page",
        () => type,
        () =>
          mediaPage(
            type,
            "https://example.com/v/x/1/a?" + g.str(),
            "https://example.com",
            "https://example.com",
          ),
      );
      await sheet?.text();
    }
    if (
      typeof stays(
        "escape",
        () => show(slug),
        () => escape(slug),
      ) !== "string"
    )
      record("escape answer type", at);
    for (let i = 0; i < 3; i++) {
      const name = newSlug();
      if (!/^[a-z]{3,6}(-[a-z]{3,6}){3}$/.test(name))
        record("slug form", () => name);
      const one = newName();
      if (!/^(?:[kstnhmyrwgzdbp]?[aeiou]){3}$/.test(one) || one.length > 6)
        record("name form", () => one);
    }
  },
]);
checks.push([
  "keys",
  async () => {
    const value = g.chance(0.5) ? g.str() : g.pick(g.weird);
    const digest = await staysAsync(
      "hash",
      () => show(value),
      () => hash(value),
    );
    if (digest !== undefined && !/^[a-f0-9]{64}$/.test(digest))
      record("hash form", () => show(digest));
    const mac = await staysAsync(
      "hmac",
      () => show(value),
      () => hmac("secret", value),
    );
    if (mac !== undefined && !/^[a-f0-9]{64}$/.test(mac))
      record("hmac form", () => show(mac));
    const other = g.chance(0.5) ? value : value + "x";
    // Node has no timingSafeEqual, so only the Worker compares.
    if (typeof crypto.subtle.timingSafeEqual === "function") {
      const same = stays(
        "matches",
        () => `${show(value)} and ${show(other)}`,
        () => matches(value, other),
      );
      if (same !== undefined && same !== (value === other))
        record(
          "matches answer",
          () => `${same} for ${show(value)} and ${show(other)}`,
        );
    }
    const res = stays(
      "error",
      () => show(value),
      () => error(400, value, value, value),
    );
    const body = res ? ((await res.json()) as Record<string, unknown>) : {};
    if (
      body.code !== value ||
      body.message !== value ||
      body.next_action !== value
    )
      record("error answer", () => show(body));
  },
]);

/** Rules that hold without random input. */
async function fixed() {
  for (const depth of [100, 1000, 5000, 50000]) {
    const id = nested(depth);
    await staysAsync(
      "rpc",
      () => `id depth ${depth}`,
      () => rpc({ jsonrpc: "2.0", id, method: "ping" }, "ploplet", []),
    );
    await staysAsync(
      "rpc",
      () => `id depth ${depth} and an error`,
      () => rpc({ jsonrpc: "1", id, method: "nope" }, "ploplet", []),
    );
  }
  for (const address of [
    "1:2:3:4:5:6:7:8::9:10",
    "1::2::3",
    ":::",
    "a:b:c:d:e:f:g:h::",
    "1:2:3:4:5:6:7:8:9",
    "1:2:3:4:5:6:7:8::",
    "::ffff:1.2.3.4",
    "",
  ])
    stays(
      "network",
      () => show(address),
      () => network(address),
    );
  for (const name of [
    "x".repeat(119) + "😀",
    "\ud800",
    "a\ufffeb",
    "￾",
    "\u{10ffff}",
    "\ufdd0",
    "a\u0000b\u200b",
  ]) {
    const clean = stays(
      "title",
      () => show(name),
      () => title(name, "x"),
    );
    if (typeof clean !== "string") continue;
    if (lone.test(clean))
      record("title keeps a lone surrogate", () => show(name));
    if (outsideXml.test(clean))
      record("title keeps a character outside XML", () => show(name));
  }
}

/** Reports a time that grows much faster than the input. */
function scaled<T>(
  what: string,
  make: (size: number) => T,
  run: (input: T) => unknown,
) {
  const sizes = [25000, 100000, 400000];
  const times = sizes.map((size) => {
    const input = make(size);
    for (let i = 0; i < 2; i++) run(input);
    const start = performance.now();
    run(input);
    return performance.now() - start;
  });
  const ratio = times[2] / Math.max(1, times[0]);
  const line = `${what}: ${sizes.join(", ")} characters in ${times.map((t) => t.toFixed(0)).join(", ")} ms`;
  if (ratio > 80 || times[2] > 3000)
    record(
      "time grows faster than the input",
      () => `${line} (ratio ${ratio.toFixed(0)})`,
    );
  else console.log(`time ${line}`);
}
const lines = {
  emphasis: "*a *a *a ",
  link: "[a](b 'title') and ![x](y) ",
  quote: "> quoted line with *markup* and [a](b) ",
  list: "  - item one\n  - item two with `code` and **bold**\n",
  table: "| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n",
  fence: "```\ncode line\n```\n",
  heading: "### heading with [a](b) and *a* and _a_\n",
  reference: "[a]: https://example.com/x\n\nsee [a], [b], [c] and [a][]\n",
  breaks: "text with two spaces  \nand a backslash\\\n",
  html: '<div class="x"><span>a &amp; b</span></div>\n\nline\n',
  nested: "> > > > > > > > deep quote line\n",
  dashes: "----------\n",
};

test(`pure fuzz seed ${seed}`, async () => {
  g.reseed(seed);
  await fixed();
  for (let i = 0; i < count; i++) {
    const index = Math.min(
      checks.length - 1,
      Math.floor(g.rnd() * checks.length),
    );
    await checks[index][1]();
  }
  for (const [name, text] of Object.entries(lines)) {
    scaled(
      `markdown ${name}`,
      (size) => text.repeat(Math.ceil(size / text.length)).slice(0, size),
      (source) => md(source),
    );
  }
  // `text` gives one short piece, so a document is many pieces together.
  const pieces = (size: number) => {
    const parts: string[] = [];
    let total = 0;
    while (total < size) {
      const part = g.text(200);
      parts.push(part, g.pick(["\n", "\n\n", " "]));
      total += part.length + 2;
    }
    return parts.join("");
  };
  scaled("markdown with a mixed document", pieces, (source) => md(source));
  scaled(
    "csv table",
    (size) => 'a,b,c\n1,"two",3\n'.repeat(size / 12),
    (text) => csvTable(text, 500000),
  );
  scaled(
    "json tree",
    (size) =>
      JSON.stringify(Array.from({ length: size / 8 }, (_, at) => [at, "x"])),
    (text) => jsonTree(text),
  );
  scaled(
    "search",
    (size) =>
      sections(
        "https://example.com",
        "# T\n" + "## Part\n\ntext of the part with words\n".repeat(size / 40),
      ),
    (all) => search(all, "part text with words of the", 5),
  );
  scaled(
    "markdown in a quote of depth 8",
    (size) =>
      ("> ".repeat(8) + "quoted *text* line with [a](b)\n").repeat(size / 48),
    (source) => md(source),
  );
  // One sign, many times. A parser that scans ahead for a partner sign
  // for each one of them takes time that grows with the square of the size.
  const mdSigns = [
    "*",
    "**",
    "_",
    "*a",
    "[",
    "![",
    "[a](b ",
    "]",
    "`",
    "`a",
    "<",
    "&",
    "&#x",
    "|",
  ];
  const mdOf = (source: string) => md(source);
  for (const sign of mdSigns) {
    const whole = (size: number) => sign.repeat(Math.ceil(size / sign.length));
    scaled(`markdown with only ${JSON.stringify(sign)}`, whole, mdOf);
  }
  scaled(
    "markdown with one long quote sign line",
    (size) => ">".repeat(size - 2) + "\nx",
    mdOf,
  );
  scaled(
    "markdown with one long list item",
    (size) => "- a\n" + " b".repeat(size / 2),
    mdOf,
  );
  scaled(
    "markdown with a wide table",
    (size) => "|" + " a|".repeat(size / 3) + "\n|" + "---|".repeat(size / 4),
    mdOf,
  );
  const csvOf = (text: string) => csvTable(text, 500000);
  const csvShapes: [string, (size: number) => string][] = [
    ["one cell", (size) => "a".repeat(size)],
    ["one quoted cell", (size) => '"' + "a".repeat(size)],
    ["quote signs", (size) => '"'.repeat(size)],
    ["paired quote signs", (size) => 'a""'.repeat(size / 3)],
    ["many cells", (size) => "a,".repeat(size / 2)],
  ];
  for (const [shape, make] of csvShapes)
    scaled(`csv table with ${shape}`, make, csvOf);
  scaled(
    "text decode of bytes that are not UTF-8",
    (size) => {
      const bytes = new Uint8Array(size);
      for (let i = 0; i < size; i++) bytes[i] = (i * 7 + (i >> 3)) & 255;
      return bytes;
    },
    (bytes) => decodeText(bytes),
  );
  scaled(
    "json tree of deep arrays",
    (size) => "[".repeat(size),
    (text) => jsonTree(text),
  );

  console.log(
    `SUMMARY ${count} calls over ${checks.length} checks; ${found.size} findings`,
  );
  expect([...found.keys()]).toEqual([]);
});
