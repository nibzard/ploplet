// ABOUTME: Seeded generators for the fuzzers: numbers, strings, file names,
// ABOUTME: paths, queries, headers and JSON bodies.
export const root = "http://127.0.0.1:8787";
export const preview = "http://localhost:8787";
let state = 1;
export function reseed(seed: number) {
  state = seed >>> 0;
}
// mulberry32: one seed replays the whole run.
export const rnd = () => {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
export const int = (lo: number, hi: number) =>
  lo + Math.floor(rnd() * (hi - lo + 1));
export const pick = <T>(list: readonly T[]): T =>
  list[Math.floor(rnd() * list.length)];
export const chance = (p: number) => rnd() < p;

/** Tokens for paths, strings and JSON values. */
export const T = [
  "a",
  "abc",
  "abcd",
  "abcdef",
  "index.html",
  "index.md",
  "a.md",
  "x.json",
  "x.csv",
  "x.txt",
  "x.png",
  "x.jpg",
  "x.pdf",
  "x.mp4",
  "x.webm",
  "x.js",
  "x.css",
  "x.svg",
  "x.exe",
  "x.MP4",
  "x.Pdf",
  "og.png",
  "live",
  "json",
  "md",
  "html",
  "v",
  "v1",
  "uploads",
  "assets",
  ".well-known",
  "search",
  "mcp",
  "health",
  "waitlist",
  "confirm",
  "count",
  "publish",
  "extend",
  "delete",
  "limits",
  "ploplet.tgz",
  "ploplet-0.0.7.tgz",
  "ploplet-1.2.3.tgz",
  "SKILL.md",
  "llms.txt",
  "agents.txt",
  "http.md",
  "auth.md",
  "terms",
  "privacy",
  "openapi.json",
  "robots.txt",
  "sitemap.xml",
  "mark.svg",
  "pdf.min.mjs",
  "pdf.worker.min.mjs",
  "api-catalog",
  "ai-catalog.json",
  "server-card.json",
  "ploplet.json",
  "dropviewer.js",
  "newsreader-display.woff2",
  "plop-stamp.webp",
  "rayuka-kinato-sunaki-oneko",
  "http.md%00",
  ".well-known%2fsearch",
  "0",
  "1",
  "2",
  "9",
  "10",
  "99",
  "999999",
  "9007199254740991",
  "9007199254740993",
  "99999999999999999999999",
  "1e9",
  "0x10",
  "+1",
  "-1",
  "01",
  "1.0",
  "NaN",
  "Infinity",
  "null",
  "undefined",
  "true",
  "false",
  "..",
  ".",
  "...",
  "~",
  "-",
  "_",
  "%2e",
  "%2e%2e",
  "%2E%2E",
  "%00",
  "%0a",
  "%0d",
  "%25",
  "%",
  "%zz",
  "%c0%ae",
  "%ef%bf%bd",
  "%ff",
  "%2f",
  "%5c",
  "%3f",
  "%23",
  "%20",
  "+",
  "%252e",
  " ",
  "a b",
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "hasOwnProperty",
  "valueOf",
];

/** Characters and short strings that break encodings, parsers or renderers. */
export const weird = [
  "\ud800",
  "\udfff",
  "\udc00",
  "a\ud800b",
  "\ud83d",
  "\ude00",
  "\uffff",
  "\ufffe",
  "\u0000",
  "a\u0000b",
  "a\u001bb",
  "\u0001",
  "\u007f",
  "\u001f",
  "\u200b",
  "\ufeff",
  "\u202e",
  "\u2066",
  "\u2028",
  "\u0085",
  "a\u0301",
  "e\u0301",
  "\u00e9",
  "e\u0301",
  "\u30ab",
  "\u3300",
  "\ufffd",
  "\ud83d\ude00",
  "a\u0308",
  "\u034f",
  "\u180b",
  "\ufdd0",
  "\ufff9",
  "\U0010ffff",
  "\U00100000",
  " ".repeat(50),
  "\t",
  "\n",
  "\r\n",
  "\r",
  "​",
  "­",
  "﻿",
  "﻿",
];

/** Pieces of markup for file text, titles and Markdown. */
export const markup = [
  "<script>",
  "</script>",
  "<!--",
  "-->",
  "&lt;",
  "&amp;",
  "&#x;",
  "&notit;",
  "[a](b)",
  "[a](javascript:alert(1))",
  "![a](b)",
  "[",
  "]",
  "(",
  ")",
  "```",
  "`",
  "|a|b|",
  "---",
  "# h",
  "## h",
  "> q",
  "- i",
  "1. i",
  "*e*",
  "_e_",
  "~~s~~",
  "<img onerror=1>",
  "<svg/onload=1>",
  "</textarea>",
  "<style>",
  "<iframe src=javascript:1>",
  "javascript:",
  "data:text/html,",
  "vbscript:",
  "file:///",
  "\u000b",
  "\\\n",
  "  \n",
  "\n\n\n",
];

/** A random string that mixes normal text and hostile pieces. */
export const str = () => {
  const n = int(0, 4);
  let s = "";
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.3) s += pick(T);
    else if (r < 0.55) s += pick(weird);
    else if (r < 0.65) s += String.fromCharCode(int(0, 0xffff));
    else if (r < 0.73) s += String.fromCodePoint(int(0x10000, 0x10ffff));
    else if (r < 0.85) s += pick(markup);
    else if (r < 0.92) s += String.fromCharCode(int(0x20, 0x7e));
    else
      s += pick([
        "<",
        ">",
        "&",
        "'",
        '"',
        "`",
        "\\",
        "/",
        "%",
        "#",
        "?",
        ":",
        "*",
        "|",
        "{",
        "}",
        "[",
        "]",
        "(",
        ")",
        "$",
        "!",
        "=",
        "+",
        "-",
        "_",
        ".",
        ",",
        ";",
        "@",
        "^",
        "~",
        " ",
        "\n",
      ]).repeat(int(1, 40));
  }
  if (chance(0.02)) s = s.repeat(12);
  return s;
};

/** Text for a file: plain, markup-heavy, long, or nearly empty. */
export function text(max = 30000) {
  const r = rnd();
  let s;
  if (r < 0.5) s = str();
  else if (r < 0.7) {
    const n = int(1, 400);
    s = Array.from({ length: n }, () => pick(markup)).join(
      pick(["", " ", "\n", ""]),
    );
  } else if (r < 0.8)
    s = pick([
      "[a](b)",
      "`",
      "|",
      "#",
      ">",
      "-",
      "*",
      "_",
      "[",
      "]",
      "(",
      ")",
      "<",
      ">",
      "&",
      "\\",
      "{",
      "}",
      "a\u0301",
      "\ud83d\u200d",
      "‌",
      "\n\t ",
      "<!--",
      "<?",
      "<![CDATA[",
      "]]>",
      "<![",
      '"',
      "'",
    ]).repeat(int(1, 8000));
  else if (r < 0.9)
    s = pick(["", " ", "\n", "\ufeff", "\u0000", "\ud800", "a"]);
  else s = JSON.stringify(junk(1));
  return s.slice(0, max);
}

const words = [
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
  "A",
  "x y",
  "ü",
  "é",
  "e\u0301",
  "\u30ab",
  "nul",
  "CON",
  ".hidden",
  "-lead",
  "trail-",
  "a.b.c",
  "..x",
  "x..",
  "a..b",
  "~$f",
  "__proto__",
  "a%b",
  "a#b",
  "a?b",
  "a\\b",
  "a\ud800b",
  "a\uffffb",
  "a\u200bb",
  "a\u0000b",
  "a\u202eb",
  "a b ",
  " ",
  "..",
  ".",
  "-",
  "x".repeat(255),
  "x".repeat(511),
  "x".repeat(513),
  "é".repeat(260),
  "\ud83d\ude00".repeat(80),
];
const exts = [
  ".html",
  ".md",
  ".json",
  ".csv",
  ".txt",
  ".png",
  ".jpg",
  ".pdf",
  ".mp4",
  ".webm",
  ".js",
  ".css",
  ".svg",
  ".xml",
  ".zip",
  ".exe",
  ".HTML",
  ".Json",
  ".MP4",
  ".JPG",
  ".tgz",
  ".woff2",
  ".webp",
  ".avif",
  ".gif",
  ".mjs",
  ".",
  "..",
  "",
  ". ",
  ".exe.txt",
  ".txt.exe",
  ".js.",
  ".js ",
  ".DOCX",
  ".docm",
  ".js.on",
  ".html;",
];
/** A relative file name: some valid, some rejected by the path rule. */
export const fileName = () => {
  const dirs = [];
  for (let i = 0, n = int(0, 3); i < n; i++) dirs.push(pick(words));
  const name = pick(words) + (chance(0.85) ? pick(exts) : "");
  return [...dirs, name].join("/");
};
/** A slug in the link form: three to four names of three to six letters. */
export const slug = () => {
  const names = [];
  for (let i = 0, n = int(3, 4); i < n; i++) {
    let s = "";
    for (let j = 0, m = int(3, 6); j < m; j++)
      s += String.fromCharCode(97 + int(0, 25));
    names.push(s);
  }
  return names.join("-");
};

const queryKeys = [
  "q",
  "download",
  "clean",
  "v",
  "page",
  "event",
  "token",
  "email",
  "plan",
  "id",
  "x",
  "",
  "a b",
  "%",
  "__proto__",
  "q[]",
  "q[a]",
  "a",
  "a",
];
export const query = () => {
  const parts = [];
  for (let i = 0, n = int(1, 3); i < n; i++) {
    const key = pick(queryKeys);
    const value = (chance(0.6) ? pick(T) : str()).toWellFormed();
    const encode = chance(0.8);
    parts.push(
      (encode ? encodeURIComponent(key) : key) +
        (chance(0.9) ? "=" + (encode ? encodeURIComponent(value) : value) : ""),
    );
  }
  return "?" + parts.join(chance(0.9) ? "&" : pick([";", "&&", "&", "&"]));
};

/** A path for a site page, an API route or an odd address. */
export const path = (slugs: readonly string[]) => {
  const parts = [];
  for (let i = 0, n = int(1, 5); i < n; i++) {
    const r = rnd();
    if (r < 0.08 && slugs.length) parts.push(pick(slugs));
    else if (r < 0.12) parts.push(slug());
    else parts.push(pick(T));
  }
  let p =
    "/" + parts.join(chance(0.12) ? pick(["//", "/./", "/../", "/"]) : "/");
  if (chance(0.1))
    p += pick([
      "/",
      ".json",
      ".md",
      "/live",
      "/og.png",
      ".tgz",
      ".html",
      "%20",
      ".txt",
      ".png",
      ".PDF",
      ".webm",
      "/a.png",
      "/x.mp4",
    ]);
  if (chance(0.25)) p += query();
  if (chance(0.04)) p += "#" + pick(T);
  return p;
};

const headerValues: Record<string, string[]> = {
  Accept: [
    "*/*",
    "text/html",
    "text/html,application/xhtml+xml,*/*;q=0.8",
    "text/markdown",
    "text/markdown, text/html;q=0.9",
    "application/json",
    "text/plain",
    "",
    "text/",
    ",,,",
    "TEXT/HTML",
    "text/html;charset=utf-8",
    "text/html, text/markdown;q=0.5, */;q=0.1",
    "application/xml",
  ],
  Origin: [
    root,
    preview,
    "https://evil.example",
    "null",
    "",
    root + "/",
    "http://127.0.0.1:8788",
    "https://ploplet.xyz",
    "http://localhost:8787",
    "https://preview.ploplet.xyz",
    "HTTPS://PLOPLET.XYZ",
    "blob:null",
  ],
  Referer: [
    preview + "/",
    root + "/",
    "https://evil.example/x",
    "null",
    "not a url",
    "://",
    "http://[",
    "",
    preview + "/v/a-b-c-d/1/x.html",
    "data:text/html,x",
    "mailto:a@b.c",
    "//evil.example/",
  ],
  "Sec-Fetch-Dest": [
    "document",
    "iframe",
    "empty",
    "image",
    "video",
    "audio",
    "style",
    "script",
    "worker",
    "font",
    "object",
    "embed",
    "track",
    "",
    "x",
    "iframe, document",
    "DOCUMENT",
  ],
  "Sec-Fetch-Mode": ["navigate", "cors", "no-cors", "same-origin", "", "x"],
  "Sec-Fetch-Site": ["same-origin", "same-site", "cross-site", "none", ""],
  Range: [
    "bytes=0-",
    "bytes=0-99",
    "bytes=-5",
    "bytes=5-1",
    "bytes=abc",
    "bytes=0-1,2-3",
    "bytes=-",
    "bytes=",
    "bytes=999999999999999999999-",
    "bytes=0-0",
    "bytes=1-",
    "bytes=0-99999999999999999999",
    "items=0-1",
    "bytes=+1-",
    "bytes=1e3-",
    "bytes=0-,1-,2-",
    "bytes= 0-1",
    "BYTES=0-1",
    "bytes=-0",
    "bytes=0--1",
    "bytes=-9007199254740991-",
    "bytes=- ",
  ],
  Upgrade: ["websocket", "WebSocket", "websocket, h2c", "h2c", ""],
  Connection: ["Upgrade", "close", "keep-alive"],
  "If-None-Match": ['"*"', '"abc"', "*", '""', 'W/"x"'],
  "User-Agent": [
    "node",
    "ploplet/0.0.7",
    "Mozilla/5.0",
    "curl/8",
    "",
    "a".repeat(300),
  ],
  "X-Forwarded-Host": ["evil.example", "ploplet.xyz"],
  Forwarded: ["host=evil.example", "for=1.2.3.4"],
  "Accept-Encoding": ["gzip", "br", "identity", "gzip, deflate, br"],
  "Cache-Control": ["no-store", "no-cache", "max-age=0"],
  "Content-Language": ["en", "ja", "en-US,en;q=0.9"],
  Priority: ["u=0, i"],
  Purpose: ["prefetch"],
  "X-Requested-With": ["XMLHttpRequest"],
  Cookie: ["a=b; " + "c".repeat(500), ""],
  Authorization: ["Bearer x"],
  "Proxy-Authorization": ["Basic x"],
  TE: ["trailers"],
  "Transfer-Encoding": ["chunked"],
  Expect: ["100-continue"],
  "Content-Length": ["1", "0", "abc", "-1"],
  "Expires-At": ["1", "0", "NaN", "x"],
  Host: ["evil.example"],
  CF_IP: [],
};
export const headerNames = Object.keys(headerValues).filter(
  (k) => k !== "CF_IP",
);

/** Addresses for CF-Connecting-IP: valid forms and forms without eight groups. */
export const ips = [
  "1.2.3.4",
  "0.0.0.0",
  "255.255.255.255",
  "01.2.3.4",
  "1.2.3.4 ",
  " 1.2.3.4",
  "1.2.3",
  "1.2.3.4.5",
  "1.2.3.256",
  "-1.2.3.4",
  "0",
  "unknown",
  "a".repeat(200),
  "",
  "::",
  "::1",
  "2001:db8::1",
  "2001:0db8:0000:0000:0000:0000:0000:0001",
  "1:2:3:4:5:6:7:8",
  "1:2:3:4:5:6:7:8:9",
  "1:2:3:4:5:6:7:8::",
  "::1:2:3:4:5:6:7:8",
  "1::2::3",
  ":::::::",
  ":::",
  "12345::",
  "g::",
  " :",
  "[::1]",
  "[::1]:443",
  "1.2.3.4:5678",
  "fe80::1%eth0",
  "::ffff:1.2.3.4",
  "::ffff:102:304",
  "::FFFF:1.2.3.4",
  "::ffff:1.2.3.4:5",
  "::ffff:999.1.1.1",
  "1:2:3:4:5:6:1.2.3.4",
  "1:2:3:4:5:6:7:1.2.3.4",
  "1:2:3:4:5:6:7:8:9:10",
  "1:2:3:4:5:6:7:8::9:10",
  "1:2:3:4:5:6:7:8::9:10:11:12",
  "1:2:3:4:5:6::7:8::9",
  "::ffff:1.2.3.4:5:6:7:8",
  "1:2:3:4:5:6:7::",
  "1:2:3:4:5::7:8",
  "1:2:3:4::6:7:8",
  "1:2:3::5:6:7:8",
  "1:2::4:5:6:7:8",
  "1::3:4:5:6:7:8",
  "::2:3:4:5:6:7:8",
  "::2:3:4:5:6:7:8:9",
  "1:2:3:4:5:6:7:8:9:10:11:12:13:14:15:16:17:18:19:20",
  "ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255",
  ":1:",
  "1:",
  "::ffff:1.2.3.4%0",
  "0:0:0:0:0:0:0:0",
  "::0.0.0.0",
  "1.2.3.4, 5.6.7.8",
];

/** A small JSON value with hostile pieces. */
export const junk = (depth = 0): unknown => {
  const r = rnd();
  if (r < 0.3) return chance(0.7) ? pick(T) : str();
  if (r < 0.4) return int(-10, 1000);
  if (r < 0.45)
    return pick([
      1e21,
      -1e21,
      0.1,
      5e-324,
      1.7976931348623157e308,
      -0,
      2 ** 53,
      -(2 ** 53),
      0.1 + 0.2,
      4294967295,
      4294967296,
      2147483648,
    ]);
  if (r < 0.55) return pick([true, false, null]);
  if (depth > 2) return pick(T);
  if (r < 0.7) {
    // fromEntries makes "__proto__" an own property, like JSON.parse does.
    return Object.fromEntries(
      Array.from({ length: int(1, 3) }, () => [
        chance(0.7) ? pick(T) : str(),
        junk(depth + 1),
      ]),
    );
  }
  if (r < 0.85) return Array.from({ length: int(0, 3) }, () => junk(depth + 1));
  return str().repeat(int(1, 200));
};

const contentTypes = [
  "application/json",
  "application/json; charset=utf-8",
  "application/JSON",
  "text/json",
  "application/json;charset=utf-8",
  "application/x-www-form-urlencoded",
  "text/plain",
  "application/json;charset=iso-8859-1",
  "application/problem+json",
  "application/json;m=1",
  " application/json",
  "",
];

export type Req = {
  method: string;
  path: string;
  host: "app" | "preview";
  headers: Record<string, string>;
  body?: string | Uint8Array;
};

/** Adds a random subset of request headers. */
export function decorate(req: Req, ipRate = 0.1) {
  for (const name of headerNames)
    if (chance(name === "Accept" ? 0.7 : 0.12))
      req.headers[name] = pick(headerValues[name]);
  if (req.method === "POST" && !("Content-Type" in req.headers))
    req.headers["Content-Type"] = pick(contentTypes);
  if (chance(ipRate)) req.headers["CF-Connecting-IP"] = pick(ips);
  return req;
}

export const hex64 = () =>
  Array.from({ length: 64 }, () => int(0, 15).toString(16)).join("");
export const bytes = (n: number) =>
  Uint8Array.from({ length: n }, () => int(0, 255));

/** Byte patterns that stress text detection: BOMs, broken UTF-8, NUL runs. */
export function oddBytes(): Uint8Array {
  const patterns = [
    [0xff, 0xfe, 0x3c, 0, 0x68, 0, 0x3e, 0],
    [0xfe, 0xff, 0, 0x3c, 0, 0x68],
    [0xff, 0xfe, 0, 0, 0x3c, 0, 0, 0],
    [0, 0, 0xfe, 0xff, 0, 0, 0, 0x3c],
    [0xc0, 0x80, 0xc1, 0xbf, 0xe0, 0x80, 0x80],
    [0xed, 0xa0, 0x80, 0xf5, 0x80, 0x80, 0x80, 0xff],
    [0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80, 0xf0],
    [0, 0, 0, 0],
    [0xef, 0xbb, 0xbf, 0x23, 0x20, 0x68],
    [0x3c, 0x73, 0x63, 0x72, 0x69, 0x70, 0x74, 0x3e],
    [0x22, 0x5c, 0x75, 0x64, 0x38, 0x30, 0x30, 0x22],
    [0x7b, 0x22, 0x61, 0x22, 0x3a],
    [0x5b, 0x5b, 0x5b],
    [0x23, 0x20, 0xf0, 0x9f],
    [0x3c, 0x3f, 0x78, 0x6d, 0x6c],
    [0x25, 0x50, 0x44, 0x46],
    [0xd0, 0xcf, 0x11, 0xe0],
    [0x4d, 0x5a, 0x90, 0],
  ];
  const out = [...pick(patterns)];
  const n = int(0, 40);
  for (let i = 0; i < n; i++) out.push(chance(0.3) ? 0 : int(0, 255));
  return Uint8Array.from(out);
}

export const b64 = (data: Uint8Array) => {
  let s = "";
  for (let i = 0; i < data.length; i += 0x8000)
    s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
};
