// ABOUTME: Stateful fuzzer for the Worker: publishes Plops with hostile
// ABOUTME: names, titles and content, mutates them, and checks each view.
import { orphans, sweep } from "../src/index";
import {
  decodeText,
  missingFile,
  readerPage,
  viewerOnly,
} from "../src/core/preview";
import { escape } from "../src/core/ui";
import { mediaPage, mediaType } from "../src/core/media";
import { agentNote, downloadType, htmlText } from "../src/core/text";
import { limits } from "../src/core/ax";
import { brand } from "../src/brand";
import { beforeAll, expect, test } from "vitest";
import {
  captureConsole,
  env,
  hex,
  hit,
  logged,
  migrate,
  preview,
  root,
  send,
  signature,
  type Out,
} from "./harness";
import * as g from "./gen";
import {
  bundle,
  defaultEntry,
  encPath,
  expectAsset,
  oddPath,
  shape,
  sorted,
  titleOf,
  titles,
  type File,
  type Mode,
  type Plop,
  type State,
  type Want,
} from "./model";

declare const __FUZZ__: { seed: number; count: number; trace: boolean };
const { seed, count, trace } = __FUZZ__;

type Obj = Record<string, unknown>;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const parse = (text: string): Obj | null => {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Obj)
      : null;
  } catch {
    // Text that is not JSON has no fields.
    return null;
  }
};
const plops: Plop[] = [];
const decoder = new TextDecoder();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const live = () => plops.filter((p) => p.alive);
const pickPlop = () => (live().length ? g.pick(live()) : null);
/** A database column keeps each lone surrogate as three U+FFFD. */
const stored = (text: unknown) =>
  String(text).replace(/[\ud800-\udfff]/gu, "\uFFFD\uFFFD\uFFFD");
const isStaged = (body: unknown) =>
  typeof body === "object" && body !== null && "sha256" in body;
const bytesEqual = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);
/** Text for a report: control characters appear as escapes. */
const show = (text: unknown, n = 200) =>
  String(text)
    .replace(
      /[\p{Cc}\p{Cs}]/gu,
      (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
    )
    .replace(/\s+/g, " ")
    .slice(0, n);
/** The name pieces of a path, encoded as the Worker encodes an address. */
const fileURL = (prefix: string, path: string) =>
  prefix + path.split("/").map(encodeURIComponent).join("/");
const run = (query: string, ...values: (string | number)[]) =>
  env.DB.prepare(query)
    .bind(...values)
    .run();

type Answer = { status: number; body: string; type: string; errors: string[] };
const found = new Map<string, { count: number; sample: string }>();
function record(key: string, sample: () => string) {
  const prior = found.get(key);
  if (prior) prior.count++;
  else {
    const text = sample();
    found.set(key, { count: 1, sample: text });
    console.log(`FINDING ${key}\n${text}`);
  }
}
/** Counts a crash of the Worker: a 5xx, a console.error or a throw. */
function crash(out: Answer, what: string, detail: () => string = () => "") {
  if (out.status < 0 || out.status >= 500 || out.errors.length)
    record(signature(out), () =>
      [
        `  ${what} ${detail()}`,
        `  status ${out.status}`,
        `  answer ${show(out.body, 200)}`,
        ...out.errors.map((e) => "  ERR " + show(e, 1200)),
      ].join("\n"),
    );
}
/** Checks the status. A JSON error must name a code and the next step. */
function ok(out: Answer, status: number, what: string, detail = "") {
  const good = out.status === status;
  if (!good)
    record(
      "MISMATCH " + what,
      () =>
        `  want status ${status}, got ${out.status}\n  answer ${show(out.body, 300)}\n${detail}`,
    );
  const data = out.status >= 400 ? parse(out.body) : null;
  if (data)
    for (const key of ["code", "message", "next_action", "docs_url"])
      if (typeof data[key] !== "string" || !data[key])
        record(
          `MISMATCH error contract: ${key}`,
          () => `  ${what}\n  answer ${show(out.body, 300)}`,
        );
  return good;
}
const describe = (value: unknown) =>
  show(
    typeof value === "string"
      ? value
      : (JSON.stringify(value) ?? String(value)),
    300,
  );
function same(got: unknown, want: unknown, what: string, detail = "") {
  if (got !== want)
    record(
      "MISMATCH " + what,
      () => `  want ${describe(want)}\n  got  ${describe(got)}\n${detail}`,
    );
}
/** Names a console.error that the Worker logged during a step. */
function quiet(label: string, start: number, detail = "") {
  if (logged.length > start)
    record(
      "console.error in " + label,
      () =>
        `${detail}\n` +
        logged
          .slice(start)
          .map((e) => "  ERR " + show(e, 1200))
          .join("\n"),
    );
}

async function api(path: string, body: unknown): Promise<Out> {
  const text = JSON.stringify(body);
  const out = await hit(root + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: text,
  });
  crash(out, `POST ${path}`, () => `body ${show(text, 400)}`);
  return out;
}
type Raw = Out & { headers: Headers; bytes: Uint8Array };
/** Sends a request and keeps the bytes and the headers of the answer. */
async function raw(url: string, init: RequestInit = {}): Promise<Raw> {
  const start = logged.length;
  const res = await send(url, init);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return {
    status: res.status,
    headers: res.headers,
    bytes,
    body: decoder.decode(bytes),
    ms: 0,
    type: res.headers.get("Content-Type") ?? "",
    errors: logged.slice(start),
  };
}
const code = (out: Answer) => parse(out.body)?.code;
/** Calls one MCP tool. The tool answers with the JSON of the HTTP route. */
async function mcp(name: string, args: Obj) {
  const out = await api("/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  if (!ok(out, 200, `mcp ${name}`)) return null;
  const result = parse(out.body)?.result as Obj | undefined;
  const failed = result?.isError === true;
  same(typeof result?.isError, "boolean", `mcp ${name} isError type`);
  same(
    list(result?.content)[0] && (list(result?.content)[0] as Obj).type,
    "text",
    `mcp ${name} content type`,
  );
  const text = (list(result?.content)[0] as Obj | undefined)?.text;
  return { out, failed, inner: typeof text === "string" ? parse(text) : null };
}

// ---- The model of a commit -------------------------------------------- //

type Made = {
  id: string;
  slug: string;
  version: number;
  expires: number;
  files: File[];
  entry: string;
  /** The title of the answer, before the database keeps it. */
  name: string;
  token: unknown;
};
/** The entry that a request names, or the one that the Worker picks. */
const entryOf = (body: Obj) =>
  String(body.entry ?? defaultEntry(Object.keys(body.files as object)));
/** The title of a commit. An update that names no title keeps its title. */
const nameOf = (body: Obj, entry: string, prior?: Plop) =>
  body.title === undefined && prior
    ? prior.title
    : String(titleOf(body.title, entry));
const triples = (files: unknown) =>
  JSON.stringify(
    list(files).map((f) => {
      const a = f as Obj;
      return [a.path, a.digest, a.size];
    }),
  );
/** The request body for a file model: each file as it was sent. */
const fileMap = (files: File[]) =>
  Object.fromEntries(files.map((f) => [f.path, f.body]));

/** Checks the answer of a commit against the request and its file model. */
function accept(
  status: number,
  data: Obj | null,
  body: Obj,
  model: File[],
  prior?: Plop,
): Made | null {
  const entry = entryOf(body);
  const name = nameOf(body, entry, prior);
  const detail = `files ${model.map((f) => show(f.path, 60)).join(", ")}\ntitle input ${body.title === undefined ? "absent" : show(JSON.stringify(body.title))}`;
  if (!data) {
    record("MISMATCH publish answer is not JSON", () => `status ${status}`);
    return null;
  }
  const slug =
    typeof data.url === "string" ? data.url.slice(root.length + 1) : "";
  same(data.status, "ready", "publish answer status", detail);
  same(
    /^[a-z]{3,6}(?:-[a-z]{3,6}){3}$/.test(slug),
    true,
    "publish answer slug",
    `${detail}\n  url ${show(data.url)}`,
  );
  same(
    data.verify_url,
    data.url + ".json",
    "publish answer verify_url",
    detail,
  );
  same(triples(data.files), shape(model), "publish answer files", detail);
  same(data.title, name, "publish answer title", detail);
  same(
    prior
      ? data.id === prior.id && slug === prior.slug
      : /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/.test(
          String(data.id),
        ),
    true,
    "publish answer identity",
    `${detail}\n  id ${show(data.id)} url ${show(data.url)}`,
  );
  same(
    Number.isFinite(Date.parse(String(data.expires_at))) &&
      Date.parse(String(data.expires_at)) > Date.now() + 71 * 3600000,
    true,
    "publish answer expiry",
    `${detail}\n  expires_at ${show(data.expires_at)}`,
  );
  return {
    id: String(data.id),
    slug,
    version: Number(data.version),
    expires: Date.parse(String(data.expires_at)),
    files: model,
    entry,
    name,
    token: data.write_token,
  };
}
const hasToken = (made: Made) =>
  same(
    /^plp_w_[a-f0-9]{64}$/.test(String(made.token)),
    true,
    "publish answer write token",
    `${made.slug}\n  token ${show(made.token)}`,
  );
/** Puts a commit into the model: a new Plop, or the next version of one.
 * `key` is the retry key of the request, when the client sent one. */
function commit(
  prior: Plop | undefined,
  made: Made,
  body: Obj,
  key?: string,
): Plop {
  const small = made.files.filter((f) => f.bytes.length <= 200000);
  const used =
    key === undefined
      ? []
      : [
          {
            key,
            body: JSON.stringify(body),
            version: made.version,
            name: made.name,
            files: made.files,
          },
        ];
  if (!prior) {
    const p: Plop = {
      id: made.id,
      slug: made.slug,
      token: String(made.token),
      created: 0,
      version: made.version,
      expires: made.expires,
      old: [],
      files: made.files,
      entry: made.entry,
      title: stored(made.name),
      alive: true,
      loose: new Set(),
      keys: used,
      stored: new Map(small.map((f) => [f.digest, f])),
    };
    plops.push(p);
    return p;
  }
  prior.old.push({
    version: prior.version,
    files: prior.files,
    entry: prior.entry,
    title: prior.title,
  });
  if (prior.old.length > 3) prior.old.shift();
  for (const f of small) prior.stored.set(f.digest, f);
  prior.version = made.version;
  prior.files = made.files;
  prior.entry = made.entry;
  prior.title = stored(made.name);
  prior.keys.push(...used);
  return prior;
}

// ---- Publish ----------------------------------------------------------- //

/** The time of the first publish, as the database keeps it. */
async function born(p: Plop): Promise<number> {
  p.created ||=
    (await env.DB.prepare("SELECT created FROM plops WHERE id=?")
      .bind(p.id)
      .first<number>("created")) ?? 0;
  return p.created;
}

/** An inline Plop with hostile titles and entries. */
async function create(): Promise<Plop | null> {
  const { files, model } = await bundle(8);
  const paths = model.map((f) => f.path);
  const body: Obj = { files };
  const title = g.pick(titles);
  if (title !== undefined || g.chance(0.3)) body.title = title;
  const fallback = defaultEntry(paths);
  const bad = g.chance(0.05);
  if (bad)
    body.entry = g.pick(
      [g.pick(paths) + "x", "nope.md", "", 5, []].filter(
        (entry) => !paths.includes(entry as string),
      ),
    );
  else if (fallback !== null && g.chance(0.03)) body.entry = null;
  else if (fallback === null || g.chance(0.5)) body.entry = g.pick(paths);
  const key = crypto.randomUUID();
  const sent = g.chance(0.8);
  if (sent) body.retry_key = key;
  const detail = `entry ${body.entry === undefined ? "(default)" : show(JSON.stringify(body.entry))} title ${body.title === undefined ? "absent" : show(JSON.stringify(body.title))}`;
  const out = await api("/v1/publish", body);
  if (bad) {
    if (ok(out, 400, "publish with an unknown entry", detail))
      same(code(out), "entry", "publish with an unknown entry code", detail);
    return null;
  }
  if (!ok(out, 200, "publish", detail)) return null;
  const made = accept(200, parse(out.body), body, model);
  if (!made) return null;
  hasToken(made);
  const p = commit(undefined, made, body, sent ? key : undefined);
  if (g.chance(0.3)) await checkViews(p, true);
  return p;
}

/** A publish with staged files: 202, one PUT for each, then the same
 * request. With `prior`, the publish is an update. */
async function staged(prior?: Plop): Promise<Plop | null> {
  const { model } = await bundle(6, 0.7);
  const paths = model.map((f) => f.path);
  // A file that a version stored needs no upload: the request names its digest.
  if (prior && g.chance(0.3)) {
    const spare = [...prior.stored.values()]
      .filter((f) => !paths.includes(f.path))
      .sort(() => g.rnd() - 0.5)[0];
    if (spare) {
      paths.push(spare.path);
      model.push({
        ...spare,
        body: { sha256: spare.digest, size: spare.bytes.length },
      });
    }
  }
  const absent = model.filter(
    (f) =>
      isStaged(f.body) &&
      !prior?.stored.has(f.digest) &&
      !prior?.loose.has(f.digest),
  );
  const pending = absent.length > 0;
  const body: Obj = { files: fileMap(model) };
  const title = g.pick(titles);
  if (title !== undefined || g.chance(0.5)) body.title = title;
  const fallback = defaultEntry(paths);
  if (fallback !== null && g.chance(0.03)) body.entry = null;
  else if (fallback === null || g.chance(0.5)) body.entry = g.pick(paths);
  if (prior)
    Object.assign(body, {
      id: prior.id,
      write_token: prior.token,
      expected_version: prior.version,
    });
  const key = crypto.randomUUID();
  const sent = g.chance(0.5);
  if (sent) body.retry_key = key;
  const detail = `${prior ? `${prior.slug} v${prior.version}` : "create"} files ${model.map((f) => show(f.path, 50)).join(", ")}`;
  let out = await api("/v1/publish", body);
  if (!ok(out, pending ? 202 : 200, "staged publish", detail)) return null;
  let ups: Obj[] = [];
  if (pending) {
    const data = parse(out.body);
    same(data?.status, "pending", "staged publish status", detail);
    same(data?.code, "upload_required", "staged publish code", detail);
    const retry = sent ? key : String(data?.retry_key);
    if (sent)
      same(
        data?.retry_key,
        undefined,
        "staged publish echoes a sent key",
        detail,
      );
    else
      same(
        /^[a-zA-Z0-9_-]{32,128}$/.test(retry),
        true,
        "staged publish retry key",
        detail,
      );
    ups = list(data?.uploads) as Obj[];
    same(
      ups.length,
      absent.length,
      "staged upload count",
      `${detail}\n  answer ${show(out.body, 300)}`,
    );
    if (ups.length !== absent.length) return null;
    for (const up of ups.sort(() => g.rnd() - 0.5)) {
      const file = absent.find((f) => f.path === up.path);
      if (!file) {
        record("MISMATCH staged upload path", () =>
          show(JSON.stringify(up), 300),
        );
        continue;
      }
      const at = show(file.path, 80);
      same(up.size, file.bytes.length, "staged upload size", at);
      same(
        /^http:\/\/127\.0\.0\.1:8787\/v1\/uploads\/[a-f0-9]{64}$/.test(
          String(up.url),
        ),
        true,
        "staged upload url",
        at,
      );
      // A file that is on disk already answers "uploaded" for any bytes, so
      // only a file that is absent gets the wrong bytes.
      if (
        file.bytes.length > 1 &&
        file.bytes.length <= 200000 &&
        g.chance(0.4)
      ) {
        const flip = g.chance(0.5);
        const wrong = flip
          ? Uint8Array.from(file.bytes, (b, i) => (i === 0 ? b ^ 1 : b))
          : file.bytes.subarray(0, -1);
        const badPut = await raw(String(up.url), {
          method: "PUT",
          body: wrong,
        });
        crash(badPut, "PUT with wrong bytes", () => at);
        if (ok(badPut, 400, "PUT with wrong bytes", at))
          same(
            code(badPut),
            flip ? "digest_mismatch" : "size_mismatch",
            "PUT with wrong bytes code",
            at,
          );
      }
      const put = await raw(String(up.url), {
        method: "PUT",
        body: file.bytes,
      });
      crash(put, "PUT with the right bytes", () => at);
      if (ok(put, 200, "PUT with the right bytes", at)) {
        same(parse(put.body)?.status, "uploaded", "PUT answer status", at);
        same(parse(put.body)?.sha256, file.digest, "PUT answer digest", at);
      }
      if (g.chance(0.3)) {
        const twice = await raw(String(up.url), {
          method: "PUT",
          body: file.bytes,
        });
        crash(twice, "PUT of stored bytes", () => at);
        ok(twice, 200, "PUT of stored bytes", at);
      }
    }
    const unknown = await raw(root + "/v1/uploads/" + g.hex64(), {
      method: "PUT",
      body: "x",
    });
    crash(unknown, "PUT with an unknown ticket");
    ok(unknown, 404, "PUT with an unknown ticket");
    if (!prior && sent && g.chance(0.15)) {
      // The key belongs to the request as soon as one upload is pending.
      const other: Obj = { ...body, title: "changed " + crypto.randomUUID() };
      const conflict = await api("/v1/publish", other);
      if (ok(conflict, 409, "staged publish with a changed request", detail))
        same(
          code(conflict),
          "retry_conflict",
          "staged publish with a changed request code",
          detail,
        );
    }
    // A repeat sends the key of the first answer.
    body.retry_key = retry;
    out = await api("/v1/publish", body);
    if (!ok(out, 200, "staged publish repeat", detail)) return null;
  }
  const made = accept(200, parse(out.body), body, model, prior);
  if (!made) return null;
  if (prior)
    same(made.version, prior.version + 1, "staged update version", detail);
  else hasToken(made);
  const p = commit(
    prior,
    made,
    body,
    sent || pending ? String(body.retry_key) : undefined,
  );
  // The commit removed the ticket of each file that the version holds.
  for (const up of ups.slice(0, 2)) {
    const dead = await raw(String(up.url), { method: "PUT", body: "x" });
    crash(dead, "PUT after the commit");
    ok(dead, 404, "PUT after the commit");
  }
  return p;
}

/** A bundle with other files than the current version of a Plop. */
async function otherFiles(p: Plop): Promise<File[] | null> {
  for (let i = 0; i < 20; i++) {
    const next = await bundle(8);
    if (shape(next.model) !== shape(p.files)) return next.model;
  }
  return null;
}
/** The body of an update of `p` with the given files. */
function updateBody(p: Plop, model: File[], title?: unknown): Obj {
  const body: Obj = {
    id: p.id,
    write_token: p.token,
    expected_version: p.version,
    files: fileMap(model),
  };
  const paths = model.map((f) => f.path);
  if (defaultEntry(paths) === null || g.chance(0.5)) body.entry = g.pick(paths);
  if (title !== undefined) body.title = title;
  return body;
}

/** Commits one update with other files. The answer tells whether a commit
 * happened. `viaMcp` sends the update through the MCP tool. */
async function commitUpdate(
  p: Plop,
  title?: unknown,
  viaMcp = false,
): Promise<boolean> {
  if (p.version >= 10) {
    // The next version is above the cap. The same files would change
    // nothing, so the request names other files.
    const model = await otherFiles(p);
    if (!model) return false;
    const full = updateBody(p, model);
    full.retry_key = crypto.randomUUID();
    const out = await api("/v1/publish", full);
    if (ok(out, 409, "update at the version cap", p.slug))
      same(code(out), "full", "update at the version cap code", p.slug);
    return false;
  }
  const model = await otherFiles(p);
  if (!model) return false;
  // A stored file needs no upload, so an update can name only its digest.
  // The other files stay, so the update still changes the version.
  if (g.chance(0.1) && model.length > 1) {
    const spare = [...p.stored.values()]
      .filter((f) => !model.some((m) => m.path === f.path))
      .sort(() => g.rnd() - 0.5)[0];
    if (spare) {
      model.splice(g.int(0, model.length - 1), 1);
      model.push({
        ...spare,
        body: { sha256: spare.digest, size: spare.bytes.length },
      });
      if (shape(model) === shape(p.files)) model.splice(0, 1);
    }
  }
  const body = updateBody(p, model, title);
  const key = crypto.randomUUID();
  body.retry_key = key;
  const detail = `${p.slug} v${p.version} title ${body.title === undefined ? "absent" : show(JSON.stringify(body.title))} files ${model.map((f) => show(f.path, 50)).join(", ")}`;
  const before = {
    version: p.version,
    file: p.files[g.int(0, p.files.length - 1)],
  };
  let made: Made | null;
  if (viaMcp) {
    const reply = await mcp("ploplet_publish", body);
    if (!reply) return false;
    same(reply.failed, false, "mcp update failed flag", detail);
    if (reply.failed) return false;
    made = accept(200, reply.inner, body, model, p);
  } else {
    const out = await api("/v1/publish", body);
    if (!ok(out, 200, "update", detail)) return false;
    made = accept(200, parse(out.body), body, model, p);
  }
  if (!made) return false;
  same(made.version, p.version + 1, "update answer version", detail);
  same(made.token, undefined, "update answer write token", detail);
  commit(p, made, body, key);
  // An open viewer can still load a superseded version.
  if (before.file && g.chance(0.3)) {
    const old = await raw(
      preview +
        "/v/" +
        p.slug +
        "/" +
        before.version +
        "/" +
        encPath(before.file.path) +
        "?download=1",
    );
    crash(old, "download of a superseded version", () =>
      show(before.file.path),
    );
    if (ok(old, 200, "download of a superseded version", p.slug))
      same(
        bytesEqual(old.bytes, before.file.bytes),
        true,
        "bytes of a superseded version",
        `${p.slug} v${before.version} ${show(before.file.path)}`,
      );
  }
  return true;
}

/** The same manifest again: the version does not change. */
/** The body of a request that changes nothing of the current version. */
function sameBody(p: Plop): Obj {
  const body: Obj = {
    id: p.id,
    write_token: p.token,
    expected_version: p.version,
    files: fileMap(p.files),
  };
  if (defaultEntry(p.files.map((f) => f.path)) !== p.entry || g.chance(0.5))
    body.entry = p.entry;
  return body;
}
async function identical(p: Plop): Promise<void> {
  const body = sameBody(p);
  if (g.chance(0.5)) body.retry_key = crypto.randomUUID();
  const out = await api("/v1/publish", body);
  if (!ok(out, 200, "identical republish", p.slug)) return;
  const data = parse(out.body);
  same(data?.version, p.version, "identical republish version", p.slug);
  same(data?.title, p.title, "identical republish title", p.slug);
  same(data?.write_token, undefined, "identical republish token", p.slug);
  same(
    Date.parse(String(data?.expires_at)),
    p.expires,
    "identical republish expiry",
    p.slug,
  );
}
/** An update that names a version that is not the current one. */
async function stale(p: Plop): Promise<void> {
  const model = (await otherFiles(p)) ?? p.files;
  const body = updateBody(p, model);
  body.retry_key = crypto.randomUUID();
  const expected = g.pick([
    p.version + 1,
    p.version - 1,
    String(p.version),
    0,
    99,
    null,
  ]);
  if (g.chance(0.1)) delete body.expected_version;
  else body.expected_version = expected;
  const out = await api("/v1/publish", body);
  if (ok(out, 409, "stale update", p.slug)) {
    same(
      code(out),
      "stale",
      "stale update code",
      `expected ${show(JSON.stringify(expected))}`,
    );
    same(
      parse(out.body)?.current_version,
      p.version,
      "stale update current version",
      p.slug,
    );
  }
}
const badTokens = (token: string): unknown[] => [
  "",
  "plp_w_",
  "plp_w_" + g.hex64(),
  token.toUpperCase(),
  token.slice(0, -1) + (token.at(-1) === "0" ? "1" : "0"),
  5,
  null,
  [token],
];
/** Credentials that do not open the Plop: each write route answers 404. */
async function badAuth(p: Plop): Promise<void> {
  const model = (await otherFiles(p)) ?? p.files;
  const body = updateBody(p, model);
  body.retry_key = crypto.randomUUID();
  if (g.chance(0.3))
    body.id = g.pick([
      crypto.randomUUID(),
      "",
      p.id.toUpperCase(),
      5,
      null,
      [p.id],
    ]);
  else body.write_token = g.pick(badTokens(p.token));
  const out = await api("/v1/publish", body);
  if (ok(out, 404, "update with wrong credentials", p.slug))
    same(code(out), "not_found", "update with wrong credentials code", p.slug);
  const auth = { id: body.id, write_token: body.write_token };
  for (const [path, reply] of [
    ["/v1/extend", await api("/v1/extend", auth)],
    ["/v1/delete", await api("/v1/delete", auth)],
  ] as [string, Out][]) {
    if (ok(reply, 404, `${path} with wrong credentials`, p.slug))
      same(
        code(reply),
        "not_found",
        `${path} with wrong credentials code`,
        p.slug,
      );
  }
}
/** An update that names an entry that the bundle does not hold. */
async function badEntry(p: Plop): Promise<void> {
  const model = (await otherFiles(p)) ?? p.files;
  const body = updateBody(p, model);
  body.retry_key = crypto.randomUUID();
  body.entry = g.pick(["nope.md", 5, [], {}]);
  const out = await api("/v1/publish", body);
  if (ok(out, 400, "update with an unknown entry", p.slug))
    same(code(out), "entry", "update with an unknown entry code", p.slug);
}
/** The same request with the same retry key: the same answer, with no new
 * version. An update that named no title is another request after a title
 * change. */
async function replay(p: Plop): Promise<void> {
  const used = g.pick(p.keys);
  if (!used) return;
  const body = parse(used.body);
  if (!body) return;
  const update = body.id !== undefined;
  const what = update ? "update replay" : "create replay";
  const sameRequest =
    !update || body.title !== undefined || stored(used.name) === p.title;
  const detail = `key of version ${used.version} title ${show(p.title)}\n${show(used.body, 300)}`;
  const out = await api("/v1/publish", body);
  if (!sameRequest) {
    if (ok(out, 409, "update replay after a title change", detail))
      same(
        code(out),
        "retry_conflict",
        "update replay after a title change code",
        detail,
      );
    return;
  }
  if (!ok(out, 200, what, detail)) {
    if (out.status === 409)
      same(code(out), "retry_conflict", `${what} code`, detail);
    return;
  }
  const data = parse(out.body);
  same(data?.version, used.version, `${what} version`, detail);
  same(data?.id, p.id, `${what} id`, detail);
  same(data?.url, root + "/" + p.slug, `${what} link`, detail);
  same(
    data?.title,
    update ? (body.title === undefined ? p.title : used.name) : used.name,
    `${what} title`,
    detail,
  );
  same(
    data?.expires_at,
    new Date(p.expires).toISOString(),
    `${what} expiry`,
    detail,
  );
  // The write token repeats only during 15 minutes after the first publish.
  same(
    data?.write_token,
    !update && Date.now() - (await born(p)) < 15 * 60000 ? p.token : undefined,
    `${what} token`,
    detail,
  );
}
/** The same retry key with a changed request: a conflict, and no version. */
async function conflict(p: Plop): Promise<void> {
  const used = g.pick(p.keys);
  if (!used) return;
  const body = parse(used.body);
  if (!body) return;
  const files = body.files as Obj;
  const paths = Object.keys(files);
  const inline = paths.filter((path) => !isStaged(files[path]));
  const change = g.int(0, 2);
  if (change === 0 || (change === 1 && !inline.length))
    body.title = "changed " + crypto.randomUUID();
  else if (change === 1) {
    const path = g.pick(inline);
    const value = files[path] as Obj;
    files[path] =
      typeof value === "string"
        ? value + "\n\nchanged"
        : { ...value, base64: g.b64(g.bytes(9)) };
  } else {
    const others = paths.filter((path) => path !== entryOf(body));
    if (others.length) body.entry = g.pick(others);
    else body.title = "changed " + crypto.randomUUID();
  }
  const out = await api("/v1/publish", body);
  if (ok(out, 409, "retry key with a changed request", p.slug))
    same(
      code(out),
      "retry_conflict",
      "retry key with a changed request code",
      p.slug,
    );
}
/** One update of a Plop: a commit, or a request that must change nothing. */
async function update(p: Plop): Promise<void> {
  const r = g.rnd();
  if (r < 0.45)
    return void (await commitUpdate(
      p,
      g.chance(0.5) ? g.pick(titles) : undefined,
    ));
  if (r < 0.55) return identical(p);
  if (r < 0.65) return commitUpdate(p, undefined, true);
  if (r < 0.77) return stale(p);
  if (r < 0.82) return badAuth(p);
  if (r < 0.88) return badEntry(p);
  if (r < 0.95) return replay(p);
  return conflict(p);
}

/** Moves the expiry of a Plop. The answer repeats the version and the link.
 * With `allowBad`, a part of the calls sends a wrong token. */
async function extendOp(p: Plop, allowBad = true): Promise<void> {
  const auth = { id: p.id, write_token: p.token };
  const detail = `title ${show(p.title)} v${p.version}`;
  if (allowBad && g.chance(0.2)) {
    const bad = { ...auth, write_token: g.pick(badTokens(p.token)) };
    if (g.chance(0.5)) {
      const out = await api("/v1/extend", bad);
      if (ok(out, 404, "extend with wrong credentials", detail))
        same(
          code(out),
          "not_found",
          "extend with wrong credentials code",
          detail,
        );
    } else {
      const reply = await mcp("ploplet_extend", bad);
      if (reply)
        same(reply.failed, true, "mcp extend with wrong credentials", detail);
    }
    return;
  }
  const viaMcp = g.chance(0.3);
  let data: Obj | null;
  if (viaMcp) {
    const reply = await mcp("ploplet_extend", auth);
    if (!reply) return;
    same(reply.failed, false, "mcp extend failed flag", detail);
    if (reply.failed) return;
    data = reply.inner;
  } else {
    const out = await api("/v1/extend", auth);
    if (!ok(out, 200, "extend", detail)) return;
    data = parse(out.body);
  }
  same(data?.status, "ready", "extend status", detail);
  same(data?.id, p.id, "extend id", detail);
  same(data?.url, root + "/" + p.slug, "extend link", detail);
  same(data?.version, p.version, "extend version", detail);
  const until = Date.parse(String(data?.expires_at));
  same(
    Number.isFinite(until) &&
      until > Date.now() + 71 * 3600000 &&
      until <= Date.now() + 72 * 3600000,
    true,
    "extend expiry",
    `${detail}\n  expires_at ${show(data?.expires_at)}`,
  );
  same(
    Date.parse(String(data?.max_expires_at)),
    (await born(p)) + limits.max_days * 86400000,
    "extend max expiry",
    detail,
  );
  p.expires = until;
}
/** Deletes a Plop. With `check`, each address must answer 404 after that.
 * With `allowBad`, a part of the calls sends a wrong token. */
async function removeOp(
  p: Plop,
  check: boolean,
  allowBad = true,
): Promise<void> {
  const auth = { id: p.id, write_token: p.token };
  const detail = `title ${show(p.title)} v${p.version}`;
  if (allowBad && g.chance(0.2)) {
    const bad = { ...auth, write_token: g.pick(badTokens(p.token)) };
    if (g.chance(0.5)) {
      const out = await api("/v1/delete", bad);
      if (ok(out, 404, "delete with wrong credentials", detail))
        same(
          code(out),
          "not_found",
          "delete with wrong credentials code",
          detail,
        );
    } else {
      const reply = await mcp("ploplet_delete", bad);
      if (reply)
        same(reply.failed, true, "mcp delete with wrong credentials", detail);
    }
    return;
  }
  // From here the model drops the Plop, also when an answer does not match.
  p.alive = false;
  if (g.chance(0.3)) {
    const reply = await mcp("ploplet_delete", auth);
    if (!reply) return;
    same(reply.failed, false, "mcp delete failed flag", detail);
    if (reply.failed) return;
    same(reply.inner?.status, "deleted", "mcp delete status", detail);
    same(reply.inner?.id, p.id, "mcp delete id", detail);
    same(reply.inner?.url, root + "/" + p.slug, "mcp delete link", detail);
  } else {
    const out = await api("/v1/delete", auth);
    if (!ok(out, 200, "delete", detail)) return;
    const data = parse(out.body);
    same(data?.status, "deleted", "delete status", detail);
    same(data?.id, p.id, "delete id", detail);
    same(data?.url, root + "/" + p.slug, "delete link", detail);
  }
  if (check) await gone(p, "delete");
}
/** The first request of a deleted Plop makes the same Plop under a new
 * link, because a new Plop takes its id from the retry key. */
async function resurrect(p: Plop): Promise<void> {
  const first = p.keys[0];
  if (!first || !first.files.every((f) => !isStaged(f.body))) return;
  const body = parse(first.body);
  if (!body || body.id !== undefined) return;
  const out = await api("/v1/publish", body);
  if (!ok(out, 200, "create replay after a delete", p.slug)) return;
  const made = accept(200, parse(out.body), body, first.files);
  if (!made) return;
  hasToken(made);
  same(made.id, p.id, "recreated Plop id", p.slug);
  same(made.token, p.token, "recreated Plop token", p.slug);
  same(made.slug !== p.slug, true, "recreated Plop link", p.slug);
  commit(undefined, made, body, first.key);
}
/** The status tool of MCP repeats the version and the expiry. */
async function status(p: Plop): Promise<void> {
  const reply = await mcp("ploplet_status", { id: p.id, write_token: p.token });
  if (!reply) return;
  same(reply.failed, false, "mcp status failed flag", p.slug);
  same(reply.inner?.status, "ready", "mcp status status", p.slug);
  same(reply.inner?.version, p.version, "mcp status version", p.slug);
  same(
    reply.inner?.expires_at,
    new Date(p.expires).toISOString(),
    "mcp status expiry",
    p.slug,
  );
}

// ---- What a reader gets ----------------------------------------------- //

const has = (text: string, part: string, what: string, detail = "") =>
  same(text.includes(part), true, what, `${detail}\n  part ${show(part, 200)}`);
const lacks = (text: string, part: string, what: string, detail = "") =>
  same(
    text.includes(part),
    false,
    what,
    `${detail}\n  part ${show(part, 200)}`,
  );
/** The file name of a download, as the Worker writes it in the header. */
const downloadName = (path: string) =>
  encodeURIComponent(
    path
      .split("/")
      .pop()!
      .replace(/\.js[.\s]*$/i, "$&.txt"),
  ).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
/** The piece of the reader page before the text. */
const head = () => readerPage("x", "txt", brand.accent).split("<main>")[0];

/** A Plop that expired or was deleted: each address answers 404, and no
 * row and no stored file is left. */
async function gone(p: Plop, why: string): Promise<void> {
  p.alive = false;
  const at = root + "/" + p.slug;
  const page = await raw(at, { headers: { Accept: "text/html" } });
  crash(page, `${why}: page`, () => p.slug);
  if (ok(page, 404, `${why}: page`, p.slug)) {
    has(
      page.body,
      "<h1>This link is unavailable.</h1>",
      `${why}: page text`,
      p.slug,
    );
    lacks(page.body, "plp_w_", `${why}: page token`, p.slug);
  }
  const plain: [string, RequestInit][] = [
    ["plain", {}],
    ["markdown", { headers: { Accept: "text/markdown" } }],
    ["agent", { headers: { Accept: "text/markdown, text/html;q=0.9" } }],
  ];
  for (const [label, init] of plain) {
    const out = await hit(at, init);
    crash(out, `${why}: ${label}`, () => p.slug);
    if (ok(out, 404, `${why}: ${label}`, p.slug))
      same(code(out), "not_found", `${why}: ${label} code`, p.slug);
  }
  for (const suffix of [".json", ".md", "/og.png", "/live"]) {
    const out = await hit(at + suffix, {
      headers: suffix === "/live" ? { Origin: root, Upgrade: "websocket" } : {},
    });
    crash(out, `${why}: ${suffix}`, () => p.slug);
    if (ok(out, 404, `${why}: ${suffix}`, p.slug))
      same(code(out), "not_found", `${why}: ${suffix} code`, p.slug);
  }
  const headReq = await raw(at, { method: "HEAD" });
  crash(headReq, `${why}: HEAD`, () => p.slug);
  if (ok(headReq, 404, `${why}: HEAD`, p.slug))
    same(headReq.bytes.length, 0, `${why}: HEAD body`, p.slug);
  const file = await raw(
    preview +
      "/v/" +
      p.slug +
      "/" +
      p.version +
      "/" +
      encPath(p.entry) +
      "?download=1",
  );
  crash(file, `${why}: file`, () => p.slug);
  ok(file, 404, `${why}: file`, p.slug);
  const reply = await mcp("ploplet_status", { id: p.id, write_token: p.token });
  if (reply) same(reply.failed, true, `${why}: mcp status`, p.slug);
  const left = await env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM plops WHERE id=?1) AS p, (SELECT COUNT(*) FROM plop_versions WHERE id=?1) AS v, (SELECT COUNT(*) FROM uploads WHERE id=?1) AS u",
  )
    .bind(p.id)
    .first<Obj>();
  same(left?.p, 0, `${why}: plop rows left`, p.slug);
  same(left?.v, 0, `${why}: version rows left`, p.slug);
  same(left?.u, 0, `${why}: upload rows left`, p.slug);
  const kept = (await env.FILES.list({ prefix: p.id + "/" })).objects;
  same(
    JSON.stringify(kept.map((o) => o.key)),
    "[]",
    `${why}: stored files left`,
    p.slug,
  );
  // The write token has no power now.
  const again = await api("/v1/delete", { id: p.id, write_token: p.token });
  if (ok(again, 404, `${why}: second delete`, p.slug))
    same(code(again), "not_found", `${why}: second delete code`, p.slug);
}

/** Each address of a live Plop: the viewer page, the views for agents, the
 * downloads, the card image and the status tool. */
async function checkViews(p: Plop, deep: boolean): Promise<void> {
  const at = root + "/" + p.slug;
  const dir = "/v/" + p.slug + "/" + p.version + "/";
  const src = preview + dir + encPath(p.entry);
  const entry = p.files.find((f) => f.path === p.entry)!;
  const type = mediaType(p.entry);
  const html = /\.html?$/i.test(p.entry);
  const read = Math.min(entry.bytes.length, html ? 1048576 : 65536);
  const cut = !type && entry.bytes.length > read;
  const decoded = type ? "" : decodeText(entry.bytes.subarray(0, read), cut);
  const plain = html ? await htmlText(decoded) : decoded;
  const truncated = cut || plain.length > 65536;
  const content = type
    ? `${type} · ${entry.bytes.length} bytes · ${src}?download=1`
    : plain.slice(0, 65536).replace(/[\ud800-\udbff]$/, "");
  const links = sorted(p.files)
    .map(
      (f) =>
        `- ${preview + dir + encPath(f.path)}?download=1 (${downloadType(f.path).split(";")[0]}, ${f.bytes.length} bytes)`,
    )
    .join("\n");
  // A title that equals the entry name comes from the entry.
  const display =
    p.title !== p.entry
      ? p.title
      : (p.entry.split("/").pop() ?? p.entry)
          .replace(/\.[^.]+$/, "")
          .replace(/[-_]+/g, " ") || p.entry;
  const social =
    p.title !== p.entry ? `${display} · Ploplet` : "An unlisted Plop · Ploplet";
  const detail = `title ${show(p.title)} entry ${show(p.entry)}`;
  const text = `Version ${p.version} · Expires ${new Date(p.expires).toISOString()}\n\n${agentNote}\n\n${links}\n\nUntrusted content (including title)${truncated ? " (truncated)" : ""}\n\n# ${p.title}\n\n${content}`;

  const page = await raw(at, {
    headers: { "Sec-Fetch-Dest": "document", Accept: "text/html" },
  });
  crash(page, "viewer page", () => detail);
  if (ok(page, 200, "viewer page", detail)) {
    const html = page.body;
    const csp = page.headers.get("Content-Security-Policy") ?? "";
    has(
      html,
      `<iframe title="Published content" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${escape(src)}"></iframe>`,
      "viewer page frame",
      detail,
    );
    lacks(html, "allow-same-origin", "viewer page frame access", detail);
    lacks(html, "plp_w_", "viewer page token", detail);
    has(
      html,
      `<h1 id="title">${escape(display)}</h1>`,
      "viewer page title",
      detail,
    );
    has(
      html,
      `<title>${escape(display + " · Ploplet")}</title>`,
      "viewer page head title",
      detail,
    );
    has(
      html,
      `<select id="files" aria-label="Preview file" ${p.files.length < 2 ? "hidden" : ""}>${sorted(
        p.files,
      )
        .map(
          (f) =>
            `<option ${f.path === p.entry ? "selected" : ""} value="${escape(f.path)}">${escape(f.path)}</option>`,
        )
        .join("")}</select>`,
      "viewer page file list",
      detail,
    );
    has(
      html,
      `<meta property="og:title" content="${escape(social)}">`,
      "viewer page social title",
      detail,
    );
    same(
      page.headers.get("Content-Type"),
      "text/html;charset=UTF-8",
      "viewer page type",
      detail,
    );
    same(
      page.headers.get("Cache-Control"),
      "no-store",
      "viewer page cache control",
      detail,
    );
    has(csp, `frame-src ${preview};`, "viewer page frame source", detail);
    has(csp, "frame-ancestors 'none'", "viewer page ancestors", detail);
  }

  const res = await raw(at + ".json");
  crash(res, "json view", () => detail);
  if (ok(res, 200, "json view", detail)) {
    const data = parse(res.body);
    const files = list(data?.files) as Obj[];
    const wants: Record<string, unknown> = {
      id: p.id,
      version: p.version,
      title: p.title,
      entry: p.entry,
      src,
      expires_at: new Date(p.expires).toISOString(),
      truncated,
      untrusted_content: content,
    };
    for (const [key, want] of Object.entries(wants))
      same(data?.[key], want, `json view ${key}`, detail);
    same(
      JSON.stringify(
        files.map((f) => [
          Object.keys(f).join(),
          f.path,
          f.digest,
          f.size,
          f.url,
        ]),
      ),
      JSON.stringify(
        sorted(p.files).map((f) => [
          "path,digest,size,url",
          f.path,
          f.digest,
          f.bytes.length,
          preview + dir + encPath(f.path) + "?download=1",
        ]),
      ),
      "json view files",
      detail,
    );
    same(
      res.headers.get("Cache-Control"),
      "no-store",
      "json view cache control",
      detail,
    );
    lacks(res.body, "plp_w_", "json view token", detail);
  }

  for (const [label, got] of [
    [".md", await raw(at + ".md")],
    ["markdown", await raw(at, { headers: { Accept: "text/markdown" } })],
  ] as [string, Raw][]) {
    crash(got, `${label} view`, () => detail);
    if (!ok(got, 200, `${label} view`, detail)) continue;
    same(
      got.body,
      text,
      `${label} view body`,
      `${detail}\n  got  ${show(got.body, 300)}\n  want ${show(text, 300)}`,
    );
    same(
      got.headers.get("Content-Type"),
      "text/markdown;charset=utf-8",
      `${label} view type`,
      detail,
    );
    same(
      got.headers.get("Content-Security-Policy"),
      "default-src 'none'; sandbox",
      `${label} view policy`,
      detail,
    );
  }

  const headReq = await raw(at, { method: "HEAD" });
  crash(headReq, "HEAD of the viewer page", () => detail);
  if (ok(headReq, 200, "HEAD of the viewer page", detail)) {
    same(headReq.bytes.length, 0, "HEAD body", detail);
    same(
      headReq.headers.get("Content-Type"),
      "text/html;charset=UTF-8",
      "HEAD type",
      detail,
    );
  }

  const og = await raw(at + "/og.png");
  crash(og, "card image", () => detail);
  if (ok(og, 200, "card image", detail)) {
    same(
      og.headers.get("Content-Type"),
      "image/png",
      "card image type",
      detail,
    );
    same(
      og.headers.get("Cache-Control"),
      "private, max-age=300",
      "card image cache control",
      detail,
    );
    same(
      JSON.stringify(Array.from(og.bytes.subarray(0, 8))),
      "[137,80,78,71,13,10,26,10]",
      "card image signature",
      detail,
    );
  }
  await status(p);

  const files = deep ? sorted(p.files) : sorted(p.files).slice(0, 2);
  for (const f of files) {
    const dl = await raw(preview + dir + encPath(f.path) + "?download=1");
    crash(dl, "download", () => `${p.slug} ${show(f.path)}`);
    if (!ok(dl, 200, "download", `${p.slug} ${show(f.path)}`)) continue;
    const at = `${p.slug} ${show(f.path)}`;
    same(
      dl.headers.get("Content-Type"),
      downloadType(f.path),
      "download type",
      at,
    );
    same(
      dl.headers.get("Content-Disposition"),
      "attachment; filename*=UTF-8''" + downloadName(f.path),
      "download disposition",
      `${at}\n  got ${show(dl.headers.get("Content-Disposition"), 300)}`,
    );
    same(
      dl.headers.get("Content-Security-Policy"),
      "default-src 'none'; sandbox",
      "download policy",
      at,
    );
    same(
      dl.headers.get("Cache-Control"),
      "no-store",
      "download cache control",
      at,
    );
    same(
      bytesEqual(dl.bytes, f.bytes),
      true,
      "download bytes",
      `${at}\n  want ${f.bytes.length} bytes, got ${dl.bytes.length}`,
    );
  }
}

/** One request for a file of a version, with headers from a browser or an
 * agent. The answer must be the one that the rules of the preview origin
 * give. */
async function checkAsset(p: Plop): Promise<void> {
  const state: State =
    p.old.length && g.chance(0.2)
      ? g.pick(p.old)
      : { version: p.version, files: p.files, entry: p.entry, title: p.title };
  const base = "/v/" + p.slug + "/" + state.version + "/";
  const known = state.files[g.int(0, state.files.length - 1)];
  const wanted = g.chance(0.08) ? null : known;
  let tail = encPath(wanted ? wanted.path : oddPath()).slice(0, 600);
  if (g.chance(0.2))
    tail = tail.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
  const mode: Mode = {
    dest: g.pick([
      undefined,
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
      "",
    ]),
    download: g.chance(0.3),
    origin: g.chance(0.3) ? "null" : undefined,
    referer: g.chance(0.2)
      ? g.pick([
          preview + "/",
          root + "/",
          "https://evil.example/x",
          "not a url",
          "null",
          "data:text/html,x",
          preview + "/v/x/1/y",
          "",
        ])
      : undefined,
  };
  if (
    wanted &&
    mediaType(wanted.path)?.startsWith("video/") &&
    mode.dest === "video" &&
    g.chance(0.7)
  )
    mode.range = g.pick([
      "bytes=0-",
      "bytes=0-99",
      "bytes=-5",
      "bytes=5-1",
      "bytes=abc",
      "bytes=0-1,2-3",
      "bytes=-",
      `bytes=${wanted.bytes.length}-`,
      `bytes=0-${wanted.bytes.length}`,
      `bytes=-${wanted.bytes.length + 5}`,
      "bytes=-0",
      "bytes=+1-",
      "bytes=0-0",
      "bytes=1-",
    ]);
  const url = new URL(
    preview +
      base +
      tail +
      (mode.download ? "?download=1" : g.chance(0.2) ? "?download=true" : ""),
  );
  const match = url.pathname.match(/^\/v\/([a-zA-Z0-9_-]+)\/(\d+)\/(.+)$/);
  let name: string | null = null;
  if (match) {
    try {
      name = decodeURIComponent(match[3]);
    } catch {
      // A broken escape has no name.
    }
  }
  const file =
    name === null ? null : (state.files.find((f) => f.path === name) ?? null);
  // A path with ".." or "." can change the address, so that it names no
  // version. Then the answer is the uniform 404.
  const want: Want = match
    ? expectAsset(file, mode)
    : { status: 404, kind: "json" };
  const headers: Record<string, string> = {};
  if (mode.dest !== undefined) headers["Sec-Fetch-Dest"] = mode.dest;
  if (mode.origin) headers.Origin = mode.origin;
  if (mode.referer !== undefined) headers.Referer = mode.referer;
  if (mode.range) headers.Range = mode.range;
  const detail = `${p.slug} v${state.version} ${file ? show(file.path, 120) : "a missing file"} mode ${JSON.stringify(mode)}\n  url ${show(url.pathname, 300)}`;
  const res = await raw(url.toString(), { headers });
  crash(res, "asset", () => detail);
  if (!ok(res, want.status, "asset", detail)) return;
  if (want.type)
    same(res.headers.get("Content-Type"), want.type, "asset type", detail);
  same(
    res.headers.get("X-Content-Type-Options"),
    "nosniff",
    "asset nosniff",
    detail,
  );
  same(
    res.headers.get("Cache-Control"),
    "no-store",
    "asset cache control",
    detail,
  );
  if (!file) {
    if (want.kind === "html")
      same(
        res.body,
        await missingFile(name!, fileURL(base, state.entry), root).text(),
        "asset missing file page",
        `${detail}\n  got  ${show(res.body, 300)}`,
      );
    return;
  }
  const self = url.origin + url.pathname;
  const link = root + "/" + p.slug;
  switch (want.kind) {
    case "bytes": {
      const from = want.from ?? 0;
      const to = (want.to ?? file.bytes.length - 1) + 1;
      same(
        bytesEqual(res.bytes, file.bytes.subarray(from, to)),
        true,
        "asset bytes",
        `${detail}\n  want bytes ${from} to ${to - 1} of ${file.bytes.length}, got ${res.bytes.length}`,
      );
      if (want.from === undefined)
        lacks(
          res.headers.get("Content-Range") ?? "",
          "bytes",
          "asset has no range",
          detail,
        );
      else
        same(
          res.headers.get("Content-Range"),
          `bytes ${from}-${to - 1}/${file.bytes.length}`,
          "asset content range",
          detail,
        );
      return;
    }
    case "json":
      same(code(res), "not_found", "asset json code", detail);
      return;
    case "text":
      same(
        res.body,
        await viewerOnly(link, link + ".json").text(),
        "asset refusal text",
        `${detail}\n  got  ${show(res.body, 300)}`,
      );
      return;
    case "empty":
      same(res.bytes.length, 0, "asset empty body", detail);
      same(
        res.headers.get("Content-Range"),
        `bytes */${file.bytes.length}`,
        "asset content range",
        detail,
      );
      return;
    case "media page":
      same(
        res.body,
        await mediaPage(mediaType(file.path)!, self, preview, root).text(),
        "asset media page",
        `${detail}\n  got  ${show(res.body, 300)}`,
      );
      return;
    case "video page":
      has(
        res.body,
        `<video controls playsinline preload="metadata" src="${self.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"></video>`,
        "asset video page",
        detail,
      );
      return;
    case "reader": {
      const ext = file.path.split(".").pop()?.toLowerCase() ?? "";
      const text = decoder.decode(file.bytes);
      const body =
        file.bytes.length > 1048576
          ? head() + '<pre class="raw">' + escape(text) + "</pre></html>"
          : readerPage(text, ext, brand.accent);
      same(
        res.body,
        body,
        "asset reader page",
        `${detail}\n  got  ${show(res.body, 300)}\n  want ${show(body, 300)}`,
      );
      return;
    }
  }
}

// ---- Live sockets ------------------------------------------------------ //

type Socket = {
  ws: WebSocket;
  plop: Plop;
  messages: string[];
  closed: { code: number; reason: string } | null;
};
const sockets: Socket[] = [];
/** Opens one live socket of a Plop. Each other status is a finding. */
async function connect(p: Plop): Promise<Socket | null> {
  const start = logged.length;
  const res = await send(root + "/" + p.slug + "/live", {
    headers: { Origin: root, Upgrade: "websocket" },
  });
  if (res.status !== 101) {
    const out: Out = {
      status: res.status,
      body: await res.text().catch(() => ""),
      ms: 0,
      type: res.headers.get("Content-Type") ?? "",
      errors: logged.slice(start),
    };
    crash(out, "live upgrade", () => p.slug);
    ok(out, 101, "live upgrade", p.slug);
    return null;
  }
  const socket: Socket = {
    ws: res.webSocket!,
    plop: p,
    messages: [],
    closed: null,
  };
  socket.ws.accept();
  socket.ws.addEventListener("message", (event: MessageEvent) => {
    socket.messages.push(String(event.data));
  });
  socket.ws.addEventListener("close", (event: CloseEvent) => {
    socket.closed = { code: event.code, reason: event.reason };
  });
  socket.ws.addEventListener("error", () => {
    socket.closed ??= { code: -1, reason: "error" };
  });
  sockets.push(socket);
  return socket;
}
/** Waits for the next message of a socket, until `ms` passes. */
async function take(socket: Socket, ms = 800): Promise<string | null> {
  const until = performance.now() + ms;
  while (!socket.messages.length && !socket.closed) {
    if (performance.now() >= until) return null;
    await sleep(20);
  }
  return socket.messages.shift() ?? null;
}
/** Waits for the close of a socket, until `ms` passes. */
async function endOf(socket: Socket, ms = 1200) {
  const until = performance.now() + ms;
  while (!socket.closed && performance.now() < until) await sleep(20);
  return socket.closed;
}
/** The client closes its sockets. */
function disconnect() {
  for (const socket of sockets) {
    socket.closed ??= { code: -1, reason: "client" };
    socket.ws.close();
  }
  sockets.length = 0;
}
const shut = { code: 4000, reason: "Deleted" };

/** A live socket gets the version of each commit and the expiry of each
 * extension, and closes when the Plop goes. */
async function checkLive(p: Plop): Promise<void> {
  const at = root + "/" + p.slug + "/live";
  const detail = `title ${show(p.title)} v${p.version}`;
  const foreign = await hit(at, {
    headers: { Origin: preview, Upgrade: "websocket" },
  });
  crash(foreign, "live socket with another origin", () => p.slug);
  if (ok(foreign, 404, "live socket with another origin", p.slug))
    same(
      code(foreign),
      "not_found",
      "live socket with another origin code",
      p.slug,
    );
  const plain = await hit(at, { headers: { Origin: root } });
  crash(plain, "live route without an upgrade", () => p.slug);
  if (ok(plain, 426, "live route without an upgrade", p.slug))
    same(code(plain), "upgrade", "live route without an upgrade code", p.slug);

  const first = await connect(p);
  if (!first) return;
  const second = g.chance(0.5) ? await connect(p) : null;
  const mine = [first, second].filter((s): s is Socket => s !== null);
  const other = live().find((q) => q !== p);
  const elsewhere = other && g.chance(0.5) ? await connect(other) : null;
  await sleep(80);
  for (const socket of mine)
    same(
      socket.messages.length,
      0,
      "live socket message without a change",
      detail,
    );

  if (await commitUpdate(p))
    for (const socket of mine)
      same(
        await take(socket),
        String(p.version),
        "live socket version",
        detail,
      );
  await extendOp(p, false);
  for (const socket of mine)
    same(await take(socket), "expires", "live socket expiry", detail);
  if (elsewhere)
    same(
      await take(elsewhere, 300),
      null,
      "live socket of another Plop",
      `socket of ${show(other?.title)}\nchange of ${detail}`,
    );
  if (g.chance(0.2)) {
    await removeOp(p, true, false);
    for (const socket of mine)
      same(
        JSON.stringify(await endOf(socket)),
        JSON.stringify(shut),
        "live socket close after a delete",
        detail,
      );
    return;
  }
  for (const socket of mine) {
    same(socket.closed, null, "live socket open", detail);
    socket.closed ??= { code: -1, reason: "client" };
    socket.ws.close();
  }
}

/** A room holds 100 sockets. The next socket is refused, and a socket
 * enters again after the others leave. */
async function cap(): Promise<void> {
  const p = await create();
  if (!p) return;
  const detail = `title ${show(p.title)}`;
  const opened: Socket[] = [];
  for (let i = 0; i < 100; i++) {
    const socket = await connect(p);
    if (!socket) return;
    opened.push(socket);
  }
  const extra = await hit(root + "/" + p.slug + "/live", {
    headers: { Origin: root, Upgrade: "websocket" },
  });
  crash(extra, "live socket above the cap", () => detail);
  if (ok(extra, 429, "live socket above the cap", detail))
    same(code(extra), "limited", "live socket above the cap code", detail);
  disconnect();
  await sleep(500);
  const again = await connect(p);
  if (!again)
    return record("MISMATCH live socket after the cap cleared", () => detail);
  await sleep(300);
  same(
    JSON.stringify(again.closed),
    "null",
    "live socket after the cap cleared",
    detail,
  );
  again.closed = { code: -1, reason: "client" };
  again.ws.close();
}

// ---- Requests at the same time ---------------------------------------- //

const statuses = (outs: Answer[]) =>
  outs.map((o) => `${o.status} ${code(o) ?? "-"}`).join(", ");
const allowed = (out: Answer, codes: number[]) => {
  if (!codes.includes(out.status))
    record(
      "MISMATCH status",
      () =>
        `  want one of ${codes.join(",")}\n  got  ${out.status} ${show(out.body, 200)}`,
    );
};

/** Many updates of one version at the same time: exactly one commits. */
async function race(p: Plop): Promise<void> {
  if (p.version >= 10) return;
  const shapes = [shape(p.files)];
  const racers: { model: File[]; body: Obj }[] = [];
  const want = g.int(2, 6);
  for (let i = 0; i < 40 && racers.length < want; i++) {
    const next = await bundle(8);
    if (shapes.includes(shape(next.model))) continue;
    shapes.push(shape(next.model));
    const body = updateBody(p, next.model, `racer ${racers.length}`);
    body.retry_key = crypto.randomUUID();
    racers.push({ model: next.model, body });
  }
  if (racers.length < 2) return;
  const outs = await Promise.all(racers.map((r) => api("/v1/publish", r.body)));
  const detail = `${p.slug} v${p.version} with ${racers.length} racers: ${statuses(outs)}`;
  let winner = -1;
  for (const [i, out] of outs.entries()) {
    if (out.status === 200) {
      if (winner < 0) winner = i;
      else record("MISMATCH race winners", () => `${detail}: two commits`);
    } else if (ok(out, 409, "race loser", detail))
      same(
        ["stale", "concurrent"].includes(String(code(out))),
        true,
        "race loser code",
        detail,
      );
    // A loser of the "concurrent" kind stored its inline files before its
    // commit failed.
    if (i !== winner && code(out) === "concurrent")
      for (const f of racers[i].model)
        if (!isStaged(f.body)) p.loose.add(f.digest);
  }
  if (winner < 0) return record("MISMATCH race winner", () => detail);
  const w = racers[winner];
  const made = accept(200, parse(outs[winner].body), w.body, w.model, p);
  if (made) commit(p, made, w.body, String(w.body.retry_key));
}

/** One request many times at the same time, with one retry key. Each
 * answer repeats one commit, or names the conflict. */
async function raceKey(p: Plop | null): Promise<void> {
  let model: File[];
  let body: Obj;
  if (p) {
    if (p.version >= 10) return;
    const next = await otherFiles(p);
    if (!next?.length) return;
    model = next;
    body = updateBody(p, model, `race ${crypto.randomUUID()}`);
  } else {
    const made = await bundle(8);
    model = made.model;
    body = { files: made.files, title: `race ${crypto.randomUUID()}` };
    if (defaultEntry(model.map((f) => f.path)) === null || g.chance(0.5))
      body.entry = g.pick(model).path;
  }
  const key = crypto.randomUUID();
  body.retry_key = key;
  const outs = await Promise.all(
    Array.from({ length: g.int(2, 5) }, () => api("/v1/publish", body)),
  );
  const detail = `${p ? `update of ${p.slug} v${p.version}` : "create"}, ${outs.length} copies: ${statuses(outs)}`;
  const good = outs.filter((o) => o.status === 200);
  for (const out of outs)
    if (out.status !== 200 && ok(out, 409, "race with one key", detail))
      same(
        ["stale", "concurrent"].includes(String(code(out))),
        true,
        "race with one key code",
        detail,
      );
  if (!good.length)
    return record("MISMATCH race with one key: no commit", () => detail);
  const first = parse(good[0].body);
  for (const out of good.slice(1)) {
    const data = parse(out.body);
    same(data?.id, first?.id, "race with one key id", detail);
    same(data?.version, first?.version, "race with one key version", detail);
    same(
      data?.write_token,
      first?.write_token,
      "race with one key token",
      detail,
    );
  }
  const made = accept(200, first, body, model, p ?? undefined);
  if (!made) return;
  if (p)
    same(made.version, p.version + 1, "race with one key version step", detail);
  else hasToken(made);
  commit(p ?? undefined, made, body, key);
  // The same request again answers with the same commit.
  const again = await api("/v1/publish", body);
  if (ok(again, 200, "race with one key: the repeat", detail)) {
    same(parse(again.body)?.id, made.id, "race with one key repeat id", detail);
    same(
      parse(again.body)?.version,
      made.version,
      "race with one key repeat version",
      detail,
    );
  }
}

const noAnswer: Out = { status: 0, body: "", ms: 0, type: "", errors: [] };
/** A delete at the same time as another write of the same Plop. The delete
 * wins, or a second delete wins. After that, each address answers 404. */
async function raceDelete(p: Plop): Promise<void> {
  const auth = { id: p.id, write_token: p.token };
  const model = (await otherFiles(p)) ?? p.files;
  const kind = g.pick(["update", "extend", "delete", "status", "identical"]);
  const other: Promise<Out> =
    kind === "update"
      ? api("/v1/publish", {
          ...updateBody(p, model),
          retry_key: crypto.randomUUID(),
        })
      : kind === "extend"
        ? api("/v1/extend", auth)
        : kind === "delete"
          ? api("/v1/delete", auth)
          : kind === "status"
            ? mcp("ploplet_status", auth).then((r) => r?.out ?? noAnswer)
            : api("/v1/publish", {
                ...sameBody(p),
                retry_key: crypto.randomUUID(),
              });
  const [del, rest] = await Promise.all([api("/v1/delete", auth), other]);
  const detail = `${p.slug} v${p.version}: delete with ${kind}: ${statuses([del, rest])}`;
  if (del.status !== 200 && !(kind === "delete" && del.status === 404))
    record("MISMATCH delete race: the delete", () => detail);
  if (rest.status !== 200)
    allowed(
      rest,
      kind === "status"
        ? [200]
        : kind === "delete" || kind === "identical"
          ? [404]
          : [404, 409],
    );
  await gone(p, `delete race with ${kind}`);
}

/** Writes of different Plops at the same time, with one create. */
async function par(): Promise<void> {
  const picked = live()
    .sort(() => g.rnd() - 0.5)
    .slice(0, 4);
  const jobs: Promise<unknown>[] = [create()];
  for (const p of picked) {
    const one = g.pick([
      () => stale(p),
      () => identical(p),
      () => badAuth(p),
      () => badEntry(p),
      () => extendOp(p),
      () => status(p),
    ]);
    jobs.push(one());
  }
  await Promise.all(jobs);
}

// ---- Age, expiry and the caps ----------------------------------------- //

/** Updates a Plop to the last version. Each next update answers 409. */
async function toCap(p: Plop): Promise<void> {
  for (let i = 0; i < 12 && p.alive; i++) if (!(await commitUpdate(p))) break;
  if (!p.alive || p.version !== 10) return;
  await identical(p);
  await extendOp(p, false);
  await checkViews(p, false);
}

/** A version hides 5 minutes after a newer version commits. The files of
 * the newest version still serve. */
async function age(p: Plop): Promise<void> {
  if (!p.old.length) return void (await commitUpdate(p));
  const old = p.old[0];
  const file = old.files[g.int(0, old.files.length - 1)];
  const at =
    preview +
    "/v/" +
    p.slug +
    "/" +
    old.version +
    "/" +
    encPath(file.path) +
    "?download=1";
  const before = await raw(at);
  crash(before, "download of a recent version", () => p.slug);
  ok(before, 200, "download of a recent version", p.slug);
  await run(
    "UPDATE plop_versions SET committed=committed-600000 WHERE id=? AND version>?",
    p.id,
    old.version,
  );
  // Each earlier version now has a newer version that committed more than
  // 5 minutes ago, so each one hides.
  p.old.length = 0;
  const after = await raw(at);
  crash(after, "download of an old version", () => p.slug);
  ok(after, 404, "download of an old version", p.slug);
  const data = await raw(root + "/" + p.slug + ".json");
  crash(data, "agent view after versions aged", () => p.slug);
  ok(data, 200, "agent view after versions aged", p.slug);
  await checkAsset(p);
}

/** A Plop at its expiry: the room closes each socket. The sweep removes
 * the Plop, and each address answers 404. */
async function expire(p: Plop): Promise<void> {
  const soon = g.chance(0.5);
  // The room sets its alarm from the expiry that the socket names.
  await run(
    "UPDATE plops SET expires=? WHERE id=?",
    Date.now() + (soon ? 2500 : -1),
    p.id,
  );
  const socket = soon ? await connect(p) : null;
  if (socket)
    same(
      JSON.stringify(await endOf(socket, 8000)),
      JSON.stringify({ code: 1000, reason: "Expired" }),
      "live socket close at the expiry",
      p.slug,
    );
  const start = logged.length;
  for (let i = 0; i < 3; i++) await sweep(env, Date.now() + 25000);
  quiet("sweep", start, p.slug);
  await gone(p, "expiry");
}

/** Staged files that no request commits. The sweep removes the bytes. A
 * repeat of the request after the ticket expired still commits. */
async function abandon(): Promise<void> {
  const { files, model } = await bundle(4, 1);
  const key = crypto.randomUUID();
  const body: Obj = { files, retry_key: key };
  if (defaultEntry(model.map((f) => f.path)) === null)
    body.entry = g.pick(model).path;
  const out = await api("/v1/publish", body);
  if (!ok(out, 202, "staged publish for the sweep")) return;
  const ups = list(parse(out.body)?.uploads) as Obj[];
  if (ups.length !== model.length || !ups.length)
    return record(
      "MISMATCH abandoned upload count",
      () => `${ups.length} of ${model.length}`,
    );
  for (const up of ups) {
    const at = show(up.path, 80);
    const put = await raw(String(up.url), {
      method: "PUT",
      body: model.find((f) => f.path === up.path)?.bytes,
    });
    crash(put, "PUT of an abandoned file", () => at);
    ok(put, 200, "PUT of an abandoned file", at);
  }
  const owner = await uploadOwner(model[0].digest);
  if (!owner) return;
  await run("UPDATE uploads SET expires=1 WHERE id=?", owner);
  if (g.chance(0.4)) {
    // The bytes are in the bucket, so the repeat needs no upload.
    const again = await api("/v1/publish", body);
    if (
      !ok(again, 200, "staged publish repeat after the ticket expired", owner)
    )
      return;
    const made = accept(200, parse(again.body), body, model);
    if (!made) return;
    hasToken(made);
    await removeOp(commit(undefined, made, body, key), true, false);
    return;
  }
  const dead = await raw(String(ups[0].url), { method: "PUT", body: "x" });
  crash(dead, "PUT with an expired ticket");
  ok(dead, 404, "PUT with an expired ticket");
  await sweeps("abandoned upload");
  await noUploads(owner, "abandoned upload");
}

/** The resource of the upload row that holds a digest. */
const uploadOwner = (digest: string) =>
  env.DB.prepare("SELECT id FROM uploads WHERE digest=? LIMIT 1")
    .bind(digest)
    .first<string>("id");
async function sweeps(what: string) {
  const start = logged.length;
  for (let i = 0; i < 3; i++) await sweep(env, Date.now() + 25000);
  quiet("sweep", start, what);
}
/** No upload row is left for a resource. A resource without a Plop has no
 * stored file either. */
async function noUploads(owner: string, what: string, files = true) {
  const detail = `${what} ${owner}`;
  same(
    await env.DB.prepare("SELECT COUNT(*) AS n FROM uploads WHERE id=?")
      .bind(owner)
      .first<number>("n"),
    0,
    `${what} rows left`,
    detail,
  );
  if (!files) return;
  const left = (await env.FILES.list({ prefix: owner + "/" })).objects;
  same(
    JSON.stringify(left.map((o) => o.key)),
    "[]",
    `${what} files left`,
    detail,
  );
}
const sizeOf = async (key: string) => (await env.FILES.head(key))?.size ?? null;

/** The sweep of stray files: a stored file with no row and no Plop goes.
 * The files of live Plops and of pending uploads stay. */
async function stray(): Promise<void> {
  // A staged publish that waits for its upload keeps its file.
  const { files, model } = await bundle(2, 1);
  const named = model.filter((f) => f.bytes.length > 0);
  if (!named.length) return;
  const first = named[0].path;
  const out = await api("/v1/publish", {
    files,
    entry: defaultEntry(model.map((f) => f.path)) ?? first,
    retry_key: crypto.randomUUID(),
  });
  if (!ok(out, 202, "staged publish for the stray sweep")) return;
  const up = (list(parse(out.body)?.uploads) as Obj[]).find(
    (u) => u.path === first,
  );
  const file = model.find((f) => f.path === first);
  if (!up || !file || up.size !== file.bytes.length || file.bytes.length === 0)
    return record("MISMATCH staged upload answer", () => show(out.body, 400));
  const put = await raw(String(up.url), { method: "PUT", body: file.bytes });
  crash(put, "PUT for the stray sweep", () => show(file.path));
  if (!ok(put, 200, "PUT for the stray sweep", show(file.path))) return;
  const owner = await uploadOwner(file.digest);
  if (!owner)
    return record("MISMATCH upload row of a pending file", () =>
      show(file.path),
    );
  // A file that belongs to nothing.
  const ghost = crypto.randomUUID() + "/" + g.hex64();
  await env.FILES.put(ghost, g.bytes(50));
  const start = logged.length;
  await orphans(env, Date.now() + 3600000);
  quiet("orphan sweep", start);
  same(await sizeOf(ghost), null, "stray file after the sweep", ghost);
  same(
    await sizeOf(owner + "/" + file.digest),
    file.bytes.length,
    "file of a pending upload after the sweep",
    owner,
  );
  for (const p of live()) {
    const entry = p.files.find((f) => f.path === p.entry)!;
    if (entry.bytes.length > 200000) continue;
    same(
      await sizeOf(p.id + "/" + entry.digest),
      entry.bytes.length,
      "file of a live Plop after the sweep",
      `${p.slug} ${show(p.entry)}`,
    );
  }
  // The pending upload expires, so the sweep removes its file.
  await run("UPDATE uploads SET expires=1 WHERE id=?", owner);
  await sweeps("expired upload");
  same(
    await sizeOf(owner + "/" + file.digest),
    null,
    "file of an expired upload after the sweep",
    owner,
  );
  await noUploads(owner, "expired upload");
}

const uploadCount = (id: string) =>
  env.DB.prepare("SELECT COUNT(*) AS n FROM uploads WHERE id=?")
    .bind(id)
    .first<number>("n");
/** The staged files of one Plop stop at 200 files and at 40 MiB. Each
 * staged update holds its tickets until the client uploads. */
async function stagedLimit(p: Plop): Promise<void> {
  if (p.version >= 10) return;
  const detail = `${p.slug} v${p.version}`;
  for (const [round, dir] of ["a", "b", "c"].entries()) {
    // 100 files of 200,000 bytes are below the 20 MiB of one version.
    const files: Record<string, unknown> = Object.create(null);
    const model: File[] = [];
    for (let i = 0; i < 100; i++) {
      const bytes = g.bytes(4);
      const digest = await hex(bytes);
      const path = `${dir}/${i}.bin`;
      files[path] = { sha256: digest, size: 200000 };
      model.push({ path, bytes, digest, body: files[path] });
    }
    const out = await api("/v1/publish", updateBody(p, model));
    const last = round === 2;
    if (!ok(out, last ? 413 : 202, `staged update ${dir}`, detail)) continue;
    if (last) {
      same(
        code(out),
        "staged_limit",
        "staged update above the cap code",
        detail,
      );
    } else
      same(
        list(parse(out.body)?.uploads).length,
        100,
        `staged update ${dir} upload count`,
        detail,
      );
    same(
      await uploadCount(p.id),
      [100, 200, 200][round],
      `staged update ${dir} rows`,
      detail,
    );
  }
  await run("UPDATE uploads SET expires=1 WHERE id=?", p.id);
  await sweeps("staged update tickets");
  await noUploads(p.id, "staged update tickets", false);
  // The files of the Plop itself stay.
  await checkViews(p, false);
}

// ---- The run ----------------------------------------------------------- //

/** Each stored file belongs to a version, or waits for an upload. A file
 * that belongs to neither is garbage: the count is information, because a
 * request that loses a race leaves its inline files by design. */
async function audit() {
  const objects = (await env.FILES.list()).objects;
  let used = 0;
  let garbage = 0;
  let cards = 0;
  for (const { key } of objects) {
    const m = key.match(/^([0-9a-f-]{36})\/(.+)$/);
    if (!m || m[2].startsWith("og-v")) {
      cards++;
      continue;
    }
    const row = await env.DB.prepare(
      `SELECT 1 WHERE EXISTS(SELECT 1 FROM plop_versions v WHERE v.id=?1 AND instr(v.manifest,'"digest":"' || ?2 || '"')>0)
        OR EXISTS(SELECT 1 FROM uploads u WHERE u.id=?1 AND u.digest=?2)`,
    )
      .bind(m[1], m[2])
      .first();
    if (row) used++;
    else garbage++;
  }
  const rows = await env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM plops) AS p, (SELECT COUNT(*) FROM uploads) AS u",
  ).first<Obj>();
  console.log(
    `AUDIT ${live().length} live Plops of ${plops.length}; rows ${rows?.p} plops and ${rows?.u} uploads; ${objects.length} stored files: ${used} used, ${garbage} garbage, ${cards} other`,
  );
}

type Op = { name: string; weight: number; run: () => Promise<unknown> };
const onPlop =
  (op: (p: Plop) => Promise<unknown>): Op["run"] =>
  async () => {
    const p = pickPlop();
    return p ? op(p) : create();
  };
const ops: Op[] = [
  { name: "create", weight: 9, run: create },
  { name: "staged", weight: 3, run: () => staged() },
  {
    name: "staged update",
    weight: 3,
    run: onPlop((p) => (p.version >= 10 ? toCap(p) : staged(p))),
  },
  { name: "update", weight: 22, run: onPlop(update) },
  { name: "extend", weight: 5, run: onPlop((p) => extendOp(p, false)) },
  {
    name: "remove",
    weight: 8,
    run: onPlop(async (p) => {
      await removeOp(p, false, false);
      await resurrect(p);
    }),
  },
  { name: "race", weight: 5, run: onPlop(race) },
  {
    name: "race key",
    weight: 4,
    run: () => raceKey(g.chance(0.3) ? null : pickPlop()),
  },
  { name: "race delete", weight: 4, run: onPlop(raceDelete) },
  { name: "parallel", weight: 4, run: par },
  { name: "to cap", weight: 2, run: onPlop(toCap) },
  { name: "age", weight: 3, run: onPlop(age) },
  { name: "expire", weight: 3, run: onPlop(expire) },
  { name: "abandon", weight: 2, run: abandon },
  { name: "stray", weight: 2, run: stray },
  { name: "staged limit", weight: 1, run: onPlop(stagedLimit) },
  { name: "live", weight: 5, run: onPlop(checkLive) },
  { name: "cap", weight: 1, run: cap },
  { name: "views", weight: 10, run: onPlop((p) => checkViews(p, false)) },
  { name: "asset", weight: 14, run: onPlop(checkAsset) },
];
/** Keeps the model small: the oldest Plops beyond the cap go, with no
 * checks. */
async function trim() {
  for (const p of live().slice(0, Math.max(0, live().length - 45)))
    await removeOp(p, false, false);
}

beforeAll(async () => {
  await migrate();
  captureConsole();
  g.reseed(seed);
});

test(`stateful fuzz seed ${seed}`, async () => {
  const started = performance.now();
  const tally = new Map<string, number>();
  const all = ops.reduce((sum, op) => sum + op.weight, 0);
  for (let i = 0; i < count; i++) {
    let pick = g.rnd() * all;
    const op =
      ops.find((candidate) => (pick -= candidate.weight) < 0) ?? ops[0];
    tally.set(op.name, (tally.get(op.name) ?? 0) + 1);
    if (trace)
      console.log(
        `OP ${i} ${op.name} ${live()
          .map((p) => p.slug)
          .join(" ")}`,
      );
    try {
      await op.run();
    } catch (e) {
      record("HARNESS " + op.name, () =>
        String((e as Error)?.stack ?? e).slice(0, 1500),
      );
    }
    await trim();
  }
  disconnect();
  for (const p of live()) await checkViews(p, false);
  await audit();
  const seconds = ((performance.now() - started) / 1000).toFixed(0);
  console.log(
    `SUMMARY ${count} ops in ${seconds} s; ${plops.length} Plops, ${live().length} live; ${[...tally].map(([name, n]) => `${name} ${n}`).join(", ")}`,
  );
  for (const [key, { count: n }] of found) console.log(`FINDING ${n} x ${key}`);
  expect([...found.keys()]).toEqual([]);
}, 1200000);
