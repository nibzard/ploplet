import { newSlug, viewerPath } from "../core/links";
import type { Env } from "../index";
import { error, missing, title, limits } from "../core/ax";
import { hash, matches } from "../core/auth";
import { snapshot } from "../core/r2";

export type Version = {
  id: string;
  slug: string | null;
  expires: number;
  version: number;
  manifest: string;
  title: string;
  entry: string;
  write_hash: string;
  retry_hash: string;
};
const select =
  "SELECT * FROM plops JOIN plop_versions USING(id) WHERE expires>? AND ";
export function read(env: Env, id: string) {
  return env.DB.prepare(select + "id=? ORDER BY version DESC LIMIT 1")
    .bind(Date.now(), id)
    .first<Version>();
}

export function readLink(env: Env, key: string, version?: number) {
  const lookup = /^[a-f0-9-]{36}$/.test(key)
    ? "slug IS NULL AND id=?"
    : "slug=?";
  const suffix =
    version === undefined ? " ORDER BY version DESC LIMIT 1" : " AND version=?";
  return env.DB.prepare(select + lookup + suffix)
    .bind(Date.now(), key, ...(version === undefined ? [] : [version]))
    .first<Version>();
}
export async function publish(
  env: Env,
  ip: string,
  input: Record<string, unknown>,
) {
  const { files, id, write_token, expected_version } = input;
  const key = input.retry_key ?? crypto.randomUUID();
  if (typeof key !== "string" || !/^[a-zA-Z0-9_-]{32,128}$/.test(key))
    return error(400, "invalid_key", "Use a private random UUID as retry_key.");
  const retry = await hash("retry:" + key);
  const old = await env.DB.prepare(select + "retry_hash=?")
    .bind(Date.now(), retry)
    .first<Version>();
  const updating = id !== undefined;
  const current = typeof id === "string" ? await read(env, id) : null;
  if (
    updating &&
    (!current ||
      typeof write_token !== "string" ||
      !matches(await hash(write_token), current.write_hash))
  )
    return missing();
  const version = current ? Number(expected_version) + 1 : 1;
  if (!old && current && current.version !== expected_version)
    return error(409, "stale", "Expected version does not match.");
  if (version > limits.versions)
    return error(409, "full", "Version limit reached.", "Create another item.");
  const data =
    files && typeof files === "object" && !Array.isArray(files)
      ? await snapshot(files as Record<string, unknown>)
      : undefined;
  if (!data)
    return error(
      400,
      "invalid_files",
      "Supply a map of relative paths to UTF-8 text or base64 objects for images and PDFs.",
    );
  if (data.total > limits.inline_bytes)
    return error(
      413,
      "too_large",
      "Inline limit is 30,720 bytes.",
      "Reduce the bundle. Staged uploads are unavailable locally.",
    );
  const paths = data.assets.map((a) => a.path);
  const md = paths.filter((p) => p.endsWith(".md"));
  const entry =
    input.entry ??
    (paths.includes("index.html")
      ? "index.html"
      : md.length === 1
        ? md[0]
        : paths.length === 1
          ? paths[0]
          : null);
  if (typeof entry !== "string" || !paths.includes(entry))
    return error(400, "entry", "Specify an entry file from the bundle.");
  const name = title(input.title, entry);
  const manifest = JSON.stringify(data.assets);
  const resource = current?.id ?? old?.id ?? crypto.randomUUID();
  const slug = current ? current.slug : old ? old.slug : newSlug();
  const token = current ? undefined : "plp_w_" + (await hash("write:" + key));
  const expires =
    current?.expires ?? old?.expires ?? Date.now() + limits.hours * 3600000;
  if (old) {
    if (
      old.id !== resource ||
      old.version !== version ||
      old.title !== name ||
      old.entry !== entry ||
      old.manifest !== manifest
    )
      return error(
        409,
        "retry_conflict",
        "Retry key already used for a different request.",
      );
  } else {
    if (!current) {
      const hour = Math.floor(Date.now() / 3600000);
      const bucket = await hash(ip + ":" + hour);
      const hits = await env.DB.prepare(
        "INSERT INTO rate_buckets VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 RETURNING hits",
      )
        .bind(bucket, (hour + 1) * 3600000)
        .first<number>("hits");
      if (!hits || hits > limits.creates_per_hour)
        return error(
          429,
          "limited",
          "Creation limit reached.",
          "Try again next hour.",
        );
    }
    for (const [digest, body] of data.bodies)
      await env.FILES.put(resource + "/" + digest, body);
    const statements = [];
    if (token)
      statements.push(
        env.DB.prepare(
          "INSERT INTO plops(id,write_hash,expires,slug) VALUES(?,?,?,?)",
        ).bind(resource, await hash(token), expires, slug),
      );
    statements.push(
      env.DB.prepare("INSERT INTO plop_versions VALUES(?,?,?,?,?,?)").bind(
        resource,
        version,
        name,
        entry,
        manifest,
        retry,
      ),
    );
    try {
      await env.DB.batch(statements);
    } catch (e) {
      if (String(e).includes("UNIQUE"))
        return error(
          409,
          "concurrent",
          "Concurrent publish.",
          "Retry with the same key.",
        );
      throw e;
    }
  }
  if (current && !old) await env.ROOM.getByName(resource).notify(version);
  return Response.json(
    {
      status: "ready",
      id: resource,
      title: name,
      url: env.APP_ORIGIN + viewerPath(resource, slug),
      version,
      expires_at: new Date(expires).toISOString(),
      write_token: token,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
