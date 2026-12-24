// ABOUTME: Random HTTP fuzzer for the Worker: sends generated requests through
// ABOUTME: SELF.fetch and a production-like env and reports each failure.
import worker from "../src/index";
import { beforeAll, expect, test } from "vitest";
import {
  hit,
  migrate,
  captureConsole,
  env,
  preview,
  root,
  send,
  short,
  hex,
  signature,
  type Out,
  type Sender,
} from "./harness";
import * as g from "./gen";

declare const __FUZZ__: {
  seed: number;
  count: number;
  only: number;
  prod: number;
  trace: boolean;
};
const { seed, count, only, prod: prodRate, trace } = __FUZZ__;

type Plop = {
  id: string;
  slug: string;
  token?: string;
  version: number;
  files: string[];
};
type Ticket = {
  url: string;
  path: string;
  size: number;
  bytes: Uint8Array | null;
  body: Record<string, unknown>;
  retry: string;
};
const pool: Plop[] = [];
const tickets: Ticket[] = [];

/** The production origins, so the origin checks and the https rules run. */
const prodEnv = Object.assign({}, env, {
  APP_ORIGIN: "https://ploplet.xyz",
  PREVIEW_ORIGIN: "https://preview.ploplet.xyz",
  RESEND_FROM: "Ploplet <hi@ploplet.xyz>",
  WEBMCP_TOKEN: "test-token",
});
const prodSend: Sender = (url, init) =>
  worker.fetch(
    new Request(url, init) as unknown as Parameters<typeof worker.fetch>[0],
    prodEnv,
  );

const apiPosts = [
  "/v1/publish",
  "/v1/publish",
  "/v1/publish",
  "/v1/extend",
  "/v1/delete",
  "/v1/waitlist",
  "/v1/waitlist/confirm",
  "/v1/count",
  "/mcp",
  "/mcp",
];
const emails = [
  "a@example.com",
  "A.B+c@Example.COM",
  " a@example.com ",
  "a@b.c",
  "a@b",
  "@b.c",
  "a@",
  "a@@b.c",
  "a@b.c.",
  ".a@b.c",
  "a.@b.c",
  "a b@c.d",
  "a@b.c\n",
  "a".repeat(250) + "@example.com",
  "a@" + "b".repeat(250) + ".c",
  "a@\ud800b.c",
  "é@b.c",
  "a@b.c\r\nBcc: x",
  "",
  "a@b.c; x@y.z",
  "a\x00@b.c",
  "a@b.cd",
  "a@[1.2.3.4]",
  "a@b.c.d.e",
  "<a@b.c>",
  "a+b@c.d",
  "a..b@c.d",
  '"a"@b.c',
  "a@b.c ",
  "a@b-.c",
  "a@-b.c",
];
const plans = [
  "pro_annual",
  "pro_monthly",
  "single_keep",
  "free",
  "",
  "__proto__",
  5,
];
const methods = [
  "initialize",
  "ping",
  "tools/list",
  "tools/call",
  "notifications/initialized",
  "",
  "PING",
  "tools",
  "a".repeat(100),
  "__proto__",
];
const tools = [
  "ploplet_publish",
  "ploplet_extend",
  "ploplet_delete",
  "ploplet_status",
  "__proto__",
  "toString",
  "",
  "ploplet_ping",
];
const pages = [
  "/",
  "/html-to-link",
  "/html-to-link.md",
  "/pdf-to-link",
  "/__proto__",
  "constructor",
  ["x"],
  ["x", "y"],
  1,
  null,
  "",
  "/nope",
  "/SKILL.md",
  "/",
];
const events = ["open", "prompt", "view", "", "OPEN", ["open"], 0];

const text = g.text;

async function publishBody() {
  const files: Record<string, unknown> = {};
  const staged: Record<string, Uint8Array> = {};
  const n = g.int(0, 5);
  for (let i = 0; i < n; i++) {
    const name = g.fileName();
    const r = g.rnd();
    if (r < 0.5) files[name] = text();
    else if (r < 0.64) {
      const data = g.chance(0.5) ? g.oddBytes() : g.bytes(g.int(0, 3000));
      files[name] = {
        base64: g.chance(0.95)
          ? g.b64(data)
          : g.pick(["", "!!!!", "a", "AB==CD", "a=b", "AAAA".repeat(12000)]),
      };
    } else if (r < 0.82) {
      const known = g.chance(0.8);
      const data = known
        ? g.chance(0.3)
          ? g.oddBytes()
          : g.bytes(g.int(0, 200))
        : null;
      const digest = known
        ? await hex(data!)
        : g.pick([g.hex64(), "0".repeat(64), "A".repeat(64), "zz", "", 5]);
      files[name] = {
        sha256: digest,
        size: known
          ? data!.length
          : g.pick([0, 1, 5, 20971520, 20971521, -1, 1.5, "5", null, 2 ** 53]),
      };
      if (known) staged[digest] = data!;
    } else files[name] = g.junk();
  }
  const body: Record<string, unknown> = { files };
  if (g.chance(0.5))
    body.entry = g.chance(0.65) && n ? g.pick(Object.keys(files)) : text(30);
  if (g.chance(0.4)) body.title = text(130);
  const target = g.chance(0.6) && pool.length ? g.pick(pool) : null;
  if (target) {
    body.id = target.id;
    body.write_token =
      target.token ?? g.pick([g.str(), "", "plp_w_" + g.str()]);
    body.expected_version = g.pick([
      target.version,
      target.version + 1,
      target.version - 1,
      String(target.version),
      target.version + 0.5,
      g.pick(g.T),
    ]);
  } else if (g.chance(0.1)) {
    body.id = g.pick(g.T);
    body.write_token = g.pick(g.T);
  }
  if (g.chance(0.4))
    body.retry_key = g.chance(0.7) ? crypto.randomUUID() : g.pick(g.T);
  return { body, staged };
}

function deep() {
  const n = g.pick([10, 100, 1000, 5000, 20000, 50000]);
  return g.pick([
    "[".repeat(n) + "]".repeat(n),
    '{"a":'.repeat(n) + "1" + "}".repeat(n),
    '{"' + "a".repeat(n) + '":[]}',
    "[" + ",".repeat(n) + "]",
    '{"a":' + '{"b":'.repeat(n) + "1" + "}".repeat(n) + "}",
  ]);
}

/** A body for a POST route: a JSON object near the schema, or a raw body. */
async function postBody(path: string): Promise<string | Uint8Array> {
  if (g.chance(0.22)) {
    const r = g.rnd();
    if (r < 0.2) return deep();
    if (r < 0.3) {
      const value = JSON.stringify({
        files: { a: g.str() },
        ...({} as object),
      });
      return value.slice(0, g.int(0, value.length));
    }
    if (r < 0.4)
      return g.pick([
        "",
        " ",
        "null",
        "[]",
        "1",
        '"s"',
        "true",
        "{",
        "}",
        '{"a":1,}',
        '{"a":"\\"}',
        '{"a":"\\x41"}',
        '{"a":"\\u{41}"}',
        '{"a":"\\u00"}',
        '{"a":"\ud800"}',
        '{"a":1}\u0000',
        '\ufeff{"a":1}',
        '{"a":1}{"b":2}',
        '{"__proto__":1,"a":2}',
        '{"a":1,"a":2}',
        "[object Object]",
        "a".repeat(300000),
        "é",
        "\ud800",
        "­",
        "\u{10000}".repeat(90000),
        '{"files":' + '{"a":"b",'.repeat(30000) + '"z":"w"}}',
      ]);
    if (r < 0.5) return g.oddBytes();
    if (r < 0.6) return new TextEncoder().encode('{"id":1}');
    if (r < 0.7) {
      // UTF-16LE with a BOM.
      const wide = [0xff, 0xfe];
      for (const b of new TextEncoder().encode('{"id":1}')) wide.push(b, 0);
      return Uint8Array.from(wide);
    }
    return '{"files":{"a.md":"# ' + g.str() + '"},"entry":"a.md"}';
  }
  const body: Record<string, unknown> = {};
  const keys =
    (
      {
        "/v1/publish": [
          "files",
          "entry",
          "title",
          "id",
          "write_token",
          "expected_version",
          "retry_key",
        ],
        "/v1/extend": ["id", "write_token", "hours", "expires"],
        "/v1/delete": ["id", "write_token"],
        "/v1/waitlist": ["email", "plan"],
        "/v1/waitlist/confirm": ["token", "email"],
        "/v1/count": ["event", "page"],
        "/mcp": ["jsonrpc", "id", "method", "params", "result", "error"],
      } as Record<string, string[]>
    )[path] ?? [];
  for (const key of keys) if (g.chance(0.6)) body[key] = g.junk();
  if (g.chance(0.4)) body[g.chance(0.5) ? g.pick(g.T) : g.str()] = g.junk();
  if (path === "/v1/waitlist") {
    body.email = g.pick(emails);
    if (g.chance(0.8)) body.plan = g.pick(plans);
  }
  if (path === "/v1/count") {
    if (g.chance(0.8)) body.event = g.pick(events);
    if (g.chance(0.8)) body.page = g.pick(pages);
  }
  if (path === "/v1/waitlist/confirm" && g.chance(0.5))
    body.token = g.pick([
      "",
      ".",
      "a.b",
      "x.y.z",
      "a".repeat(64) + "." + "0".repeat(64),
      g.b64(new TextEncoder().encode('["a@b.c","pro_annual",9999999999999]')) +
        "." +
        g.hex64(),
      "!!!!." + g.hex64(),
      g.b64(new TextEncoder().encode("[1,2,3]")) + "." + "f".repeat(64),
      "e30." + "0".repeat(64),
      g.hex64(),
    ]);
  if (path === "/mcp") {
    if (g.chance(0.75)) body.jsonrpc = "2.0";
    if (g.chance(0.85)) body.method = g.pick(methods);
    // A deep id as text: JSON.stringify of the same value overflows here.
    if (g.chance(0.1)) {
      const n = g.pick([1, 100, 5000, 20000, 60000, 85000]);
      const id = g.chance(0.5)
        ? "[".repeat(n) + "]".repeat(n)
        : '{"a":'.repeat(n) + "1" + "}".repeat(n);
      const rest = JSON.stringify({
        ...body,
        jsonrpc: "2.0",
        method: g.pick(methods),
        id: undefined,
      });
      return rest.replace('"jsonrpc"', '"id":' + id + ',"jsonrpc"');
    }
    if (g.chance(0.55)) body.id = g.junk();
    else delete body.id;
    if (g.chance(0.8)) {
      const target = g.chance(0.5) && pool.length ? g.pick(pool) : null;
      body.params = {
        name: g.pick(tools),
        ...(g.chance(0.8) && {
          arguments: target
            ? {
                id: target.id,
                write_token: target.token ?? "",
                expected_version: target.version,
                files: { "a.md": "x" },
              }
            : g.junk(),
        }),
      };
    }
  }
  return JSON.stringify(body);
}

type Built = {
  label: string;
  url: string;
  init: RequestInit;
  via: Sender;
  body?: Record<string, unknown>;
  staged?: Record<string, Uint8Array>;
};

/** Joins the path pieces the way a browser would encode them. */
const encodePath = (path: string) =>
  path
    .split("/")
    .map((part) => encodeURIComponent(part.toWellFormed()))
    .join("/");

function build(req: g.Req, body?: unknown, allowProd = true): Built {
  const prod = allowProd && g.chance(prodRate);
  const base = prod
    ? req.host === "preview"
      ? "https://preview.ploplet.xyz"
      : "https://ploplet.xyz"
    : req.host === "preview"
      ? preview
      : root;
  const init: RequestInit = { method: req.method, headers: req.headers };
  if (body !== undefined) init.body = body as BodyInit;
  return {
    label: `${req.method} ${req.host === "preview" ? "P" : "A"}${prod ? "(prod)" : ""} ${req.path}`,
    url: base + req.path,
    init,
    via: prod ? prodSend : send,
  };
}

/** One request from the mix: an API call, an upload, a page or a Plop view. */
async function next(): Promise<Built> {
  const r = g.rnd();
  if (r < 0.3) {
    const path = g.pick(apiPosts);
    const req = g.decorate(
      { method: "POST", path, host: "app", headers: {} },
      0.03,
    );
    if (req.method === "POST" && path === "/v1/publish" && g.chance(0.7)) {
      const { body, staged } = await publishBody();
      return { ...build(req, JSON.stringify(body)), body, staged };
    }
    if (g.chance(0.15))
      req.method = g.pick(["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]);
    return build(req, req.method === "POST" ? await postBody(path) : undefined);
  }
  if (r < 0.33) {
    const ticket = tickets.length && g.chance(0.85) ? g.pick(tickets) : null;
    const path =
      "/v1/uploads/" +
      (ticket
        ? new URL(ticket.url).pathname.slice("/v1/uploads/".length)
        : g.pick([
            g.hex64().toUpperCase(),
            g.hex64(),
            "",
            "a".repeat(65),
            g.str(),
          ]));
    const headers: Record<string, string> = {};
    if (g.chance(0.3))
      headers.Origin = g.pick([root, preview, "https://evil.example"]);
    let body: string | Uint8Array = g.pick([
      "",
      "x",
      g.oddBytes(),
      g.bytes(50),
    ]);
    if (ticket?.bytes) {
      const data = ticket.bytes;
      body = g.chance(0.7)
        ? data
        : g.pick([
            // A short body over a synthetic stream logs unhandled rejections
            // in the test runtime, so it is left to the real-HTTP checks.
            Uint8Array.from([...data, 1]),
            Uint8Array.from(data, (b, i) => (i === 0 ? b ^ 1 : b)),
            new Uint8Array(),
          ]);
    }
    // The Worker cancels the body of an upload that it refuses. In a direct
    // call the test runtime logs that as an unhandled rejection, so an
    // upload always goes through the HTTP path.
    return build({ method: "PUT", path, host: "app", headers }, body, false);
  }
  if (r < 0.55 || !pool.length)
    return build(
      g.decorate(
        {
          method: g.pick([
            "GET",
            "GET",
            "GET",
            "GET",
            "HEAD",
            "POST",
            "OPTIONS",
            "PUT",
          ]),
          path: g.path(pool.map((p) => p.slug)),
          host: g.chance(0.25) ? "preview" : "app",
          headers: {},
        },
        0.04,
      ),
    );
  const plop = g.pick(pool);
  let slug = plop.slug;
  if (g.chance(0.1))
    slug = g.pick([
      slug.toUpperCase(),
      slug.slice(0, -1),
      slug + "a",
      slug.slice(0, 8),
      slug.replace(/-/g, ""),
      slug + "-aaaa-bb",
    ]);
  const v = g.rnd();
  let path: string;
  let host: "app" | "preview" = "app";
  if (v < 0.25) path = "/" + slug;
  else if (v < 0.4) path = "/" + slug + ".json";
  else if (v < 0.5) path = "/" + slug + ".md";
  else if (v < 0.57) path = "/" + slug + "/og.png";
  else if (v < 0.62) path = "/" + slug + "/live";
  else {
    host = "preview";
    const file =
      g.chance(0.8) && plop.files.length ? g.pick(plop.files) : g.fileName();
    path =
      "/v/" +
      slug +
      "/" +
      g.pick([
        plop.version,
        plop.version - 1,
        1,
        0,
        2,
        999,
        "99999999999999999999",
        "01",
        "1e2",
        "",
      ]) +
      "/" +
      encodePath(file);
    if (g.chance(0.3)) path += g.chance(0.5) ? "?download=1" : g.query();
  }
  const headers: Record<string, string> = {};
  const req = g.decorate(
    {
      method: g.pick(["GET", "GET", "GET", "GET", "HEAD"]),
      path,
      host,
      headers,
    },
    0.03,
  );
  if (path.endsWith("/live") && g.chance(0.7)) {
    req.headers.Upgrade = "websocket";
    req.headers.Connection = "Upgrade";
  }
  if (host === "preview" && g.chance(0.6) && !("Sec-Fetch-Dest" in req.headers))
    req.headers["Sec-Fetch-Dest"] = g.pick([
      "iframe",
      "video",
      "image",
      "empty",
      "document",
      "audio",
    ]);
  if (host === "preview" && /\.mp4$|\.webm$/i.test(path) && g.chance(0.6))
    req.headers.Range = g.pick([
      "bytes=0-",
      "bytes=0-99",
      "bytes=-5",
      "bytes=5-1",
      "bytes=abc",
      "bytes=0-1,2-3",
      "bytes=-",
      "bytes=999999-",
    ]);
  return build(req);
}

const describe = (value: unknown) =>
  value instanceof Uint8Array
    ? `bytes(${value.length}) ${g.b64(value.subarray(0, 24))}`
    : short(
        typeof value === "string" ? value : String(JSON.stringify(value)),
        500,
      );

beforeAll(async () => {
  await migrate();
  captureConsole();
  g.reseed(seed);
});

test(`random HTTP: seed ${seed}, ${count} requests`, async () => {
  const found = new Map<
    string,
    { count: number; seed: number; index: number; sample: string }
  >();
  const histogram: Record<string, number> = {};
  const slow: { ms: number; label: string }[] = [];
  let harness = 0;
  let skipped = 0;
  const run = async (req: Built, index: number, tag: string) => {
    // A request that cannot be built never reaches the Worker.
    try {
      new Request(req.url, req.init);
    } catch {
      harness++;
      return null;
    }
    if (trace) console.log(`TRACE ${index}${tag} ${req.label}`);
    const out = await hit(req.url, req.init, req.via);
    histogram[out.status] = (histogram[out.status] ?? 0) + 1;
    if (out.ms > 3000)
      slow.push({
        ms: out.ms,
        label: `${index}${tag} ${req.label} ${out.status}`,
      });
    // Without a mail key the waitlist answers 503 by design.
    const closed =
      out.status === 503 && new URL(req.url).pathname === "/v1/waitlist";
    if (!closed && (out.status < 0 || out.status >= 500 || out.errors.length)) {
      const key = signature(out);
      const prior = found.get(key);
      if (prior) prior.count++;
      else {
        const sample = [
          `  seed ${seed} index ${index}${tag}`,
          `  ${req.label}`,
          `  headers ${short(JSON.stringify(req.init.headers), 700)}`,
          `  body ${describe(req.init.body)}`,
          `  status ${out.status} in ${out.ms.toFixed(0)} ms`,
          `  answer ${short(out.body, 200)}`,
          ...out.errors.map((e) => "  ERR " + short(e, 1800)),
        ].join("\n");
        found.set(key, { count: 1, seed, index, sample });
        console.log(`FINDING ${key}\n${sample}`);
      }
    }
    return out;
  };
  /** Reads the answer of a publish and remembers its state. */
  const learn = async (req: Built, out: Out | null, index: number) => {
    if (!out || (out.status !== 200 && out.status !== 202)) return;
    let data: Record<string, unknown> | null;
    try {
      data = JSON.parse(out.body);
    } catch {
      return;
    }
    if (!data || typeof data !== "object") return;
    if (out.status === 200) {
      remember(data);
      return;
    }
    if (!Array.isArray(data.uploads)) return;
    const fresh: Ticket[] = [];
    const listed = data.uploads.slice(0, 3) as {
      url: string;
      path: string;
      size: number;
    }[];
    const sent = req.body?.files as Record<string, unknown> | undefined;
    for (const up of listed) {
      const file = sent?.[up.path];
      const digest =
        file && typeof file === "object"
          ? (file as { sha256?: string }).sha256
          : undefined;
      fresh.push({
        url: up.url,
        path: up.path,
        size: up.size,
        bytes: digest ? (req.staged?.[digest] ?? null) : null,
        body: req.body!,
        retry: String(
          req.body?.retry_key ?? data.retry_key ?? crypto.randomUUID(),
        ),
      });
    }
    tickets.push(...fresh);
    // Half of the pending publishes continue at once: upload, then repeat.
    if (!g.chance(0.5)) return;
    const app = req.via === prodSend ? "https://ploplet.xyz" : root;
    for (const ticket of fresh) {
      const init: RequestInit = { method: "PUT", body: ticket.bytes ?? "x" };
      // A failed upload stream in a direct call leaves unhandled rejections
      // in the test runtime, so uploads go through the HTTP path.
      await run(
        {
          ...req,
          label: "PUT upload " + ticket.path,
          url: root + new URL(ticket.url).pathname,
          via: send,
          init,
          body: undefined,
        },
        index,
        "/up",
      );
    }
    const again: Record<string, unknown> = {
      ...req.body,
      retry_key: fresh.at(-1)?.retry,
    };
    if (g.chance(0.2)) again.title = text(60);
    const init: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(again),
    };
    const out2 = await run(
      {
        ...req,
        label: "POST repeat /v1/publish",
        url: app + "/v1/publish",
        init,
        body: again,
      },
      index,
      "/again",
    );
    if (out2?.status === 200) {
      try {
        remember(JSON.parse(out2.body));
      } catch {}
    }
  };
  const remember = (data: Record<string, unknown>) => {
    const slug =
      typeof data.url === "string" ? new URL(data.url).pathname.slice(1) : "";
    if (!slug || typeof data.id !== "string") return;
    const files = Array.isArray(data.files)
      ? data.files.map((f: { path: string }) => f.path)
      : [];
    const prior = pool.find((p) => p.id === data.id);
    const version = typeof data.version === "number" ? data.version : 1;
    if (prior) Object.assign(prior, { version, files });
    else
      pool.push({
        id: data.id,
        slug,
        token:
          typeof data.write_token === "string" ? data.write_token : undefined,
        version,
        files,
      });
    if (pool.length > 400) pool.splice(0, pool.length - 400);
  };

  for (let i = 0; i < count; i++) {
    const req = await next();
    if (only >= 0 && i !== only) {
      skipped++;
      continue;
    }
    const out = await run(req, i, "");
    if (
      req.init.method === "POST" &&
      new URL(req.url).pathname === "/v1/publish"
    )
      await learn(req, out, i);
    if (tickets.length > 60) tickets.splice(0, tickets.length - 60);
  }
  const report = [
    `SUMMARY seed ${seed} requests ${count - skipped} harness-rejected ${harness}`,
    `  statuses ${JSON.stringify(Object.fromEntries(Object.entries(histogram).sort(([a], [b]) => Number(a) - Number(b))))}`,
    `  slow ${JSON.stringify(slow.sort((a, b) => b.ms - a.ms).slice(0, 8))}`,
    ...[...found].map(([key, f]) => `  x${f.count} ${key}`),
  ].join("\n");
  console.log(report);
  expect([...found.keys()]).toEqual([]);
});
