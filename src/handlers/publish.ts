import { newSlug } from "../core/links";
import type { Env } from "../index";
import { error, missing, title, limits } from "../core/ax";
import { hash, hmac, matches, network } from "../core/auth";
import { program, snapshot } from "../core/r2";

export type Version = {
  id: string;
  slug: string;
  expires: number;
  created: number;
  version: number;
  manifest: string;
  title: string;
  entry: string;
  write_hash: string;
  retry_hash: string;
  committed: number;
};
// An open viewer can still load an older version for this long after a
// newer one commits. After that, only the newest version serves.
export const supersededMs = 5 * 60000;
// A repeated create returns the write token for this long after the first
// publish. A lost answer comes back within minutes. A later repeat can
// come from someone who guessed the retry key.
const replayMs = 15 * 60000;
const select =
  "SELECT * FROM plops JOIN plop_versions USING(id) WHERE expires>? AND ";
export function read(env: Env, id: string) {
  return env.DB.prepare(select + "id=? ORDER BY version DESC LIMIT 1")
    .bind(Date.now(), id)
    .first<Version>();
}

/**
 * Reads the newest version of a link, or one numbered version. A numbered
 * version is hidden once a newer version is older than `supersededMs`.
 */
export function readLink(env: Env, slug: string, version?: number) {
  const now = Date.now();
  if (version === undefined)
    return env.DB.prepare(select + "slug=? ORDER BY version DESC LIMIT 1")
      .bind(now, slug)
      .first<Version>();
  return env.DB.prepare(
    select +
      "slug=? AND version=? AND NOT EXISTS (SELECT 1 FROM plop_versions n WHERE n.id=plops.id AND n.version>plop_versions.version AND n.committed<=?)",
  )
    .bind(now, slug, version, now - supersededMs)
    .first<Version>();
}

/** Reads the newest version of a Plop if `write_token` belongs to it. */
export async function owned(env: Env, input: Record<string, unknown>) {
  const { id, write_token } = input;
  const current = typeof id === "string" ? await read(env, id) : null;
  return current &&
    typeof write_token === "string" &&
    matches(await hash(write_token), current.write_hash)
    ? current
    : null;
}

export async function publish(
  env: Env,
  ip: string,
  input: Record<string, unknown>,
) {
  const { files, id, write_token, expected_version } = input;
  // A key that the server makes goes back in a pending answer, because the
  // client needs it to repeat the request. A key that the client sent
  // never goes back.
  const generated = input.retry_key === undefined;
  const key = input.retry_key ?? crypto.randomUUID();
  if (typeof key !== "string" || !/^[a-zA-Z0-9_-]{32,128}$/.test(key))
    return error(400, "invalid_key", "Use a private random UUID as retry_key.");
  if (await limited(env, ip, "write", limits.writes_per_hour))
    return error(
      429,
      "limited",
      "Publish limit reached.",
      "Try again next hour.",
    );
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
  const runnable = data.assets.find((a) => program(a.path));
  if (runnable)
    return error(
      400,
      "blocked_type",
      `Ploplet does not host programs, installers, disk images or macro documents: ${runnable.path}`,
      "Leave the file out, or share it through another service.",
    );
  if (data.inline > limits.inline_bytes)
    return error(
      413,
      "too_large",
      "Inline content is limited to 30,720 bytes.",
      "Send larger files as { sha256, size }, upload them, then repeat the request.",
    );
  if (data.total > limits.version_bytes)
    return error(
      413,
      "too_large",
      "A version is limited to 20 MiB.",
      "Reduce the bundle.",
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
  const secret = env.PLOPLET_SECRET;
  // A new Plop takes its id from the retry key, so the pending call and
  // the commit after the uploads refer to the same storage prefix. The
  // secret keeps a client from computing the id or the token offline.
  const resource = current?.id ?? old?.id ?? (await derivedId(secret, key));
  const slug = current ? current.slug : old ? old.slug : newSlug();
  let token = current
    ? undefined
    : "plp_w_" + (await hmac(secret, "write:" + key));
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
    if (
      token &&
      (Date.now() - old.created > replayMs ||
        !matches(await hash(token), old.write_hash))
    )
      token = undefined;
  } else {
    const absent = [];
    for (const asset of data.staged) {
      const head = await env.FILES.head(resource + "/" + asset.digest);
      if (head?.size !== asset.size) absent.push(asset);
    }
    const staging = await env.DB.prepare(
      "SELECT 1 FROM uploads WHERE id=? LIMIT 1",
    )
      .bind(resource)
      .first();
    if (
      !current &&
      !staging &&
      (await limited(env, ip, "create", limits.creates_per_hour))
    )
      return error(
        429,
        "limited",
        "Creation limit reached.",
        "Try again next hour.",
      );
    if (absent.length) {
      const now = Date.now();
      // Count each pending file once, across every retry key of this Plop.
      const pending = await env.DB.prepare(
        "SELECT COUNT(*) AS files, COALESCE(SUM(size),0) AS bytes FROM (SELECT digest,size FROM uploads WHERE id=?1 AND expires>?2 UNION SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?3))",
      )
        .bind(
          resource,
          now,
          JSON.stringify(absent.map((a) => [a.digest, a.size])),
        )
        .first<{ files: number; bytes: number }>();
      if (
        !pending ||
        pending.files > limits.staged_files ||
        pending.bytes > limits.staged_bytes
      )
        return error(
          413,
          "staged_limit",
          "Too many pending uploads for this Plop.",
          "Finish the pending publish with its retry_key, or wait for the pending uploads to expire.",
        );
      const until = now + limits.upload_hours * 3600000;
      const uploads = [];
      const statements = [];
      for (const asset of absent) {
        const ticket = await hmac(secret, "upload:" + key + ":" + asset.digest);
        statements.push(
          env.DB.prepare(
            "INSERT OR IGNORE INTO uploads VALUES(?,?,?,?,?)",
          ).bind(await hash(ticket), resource, asset.digest, asset.size, until),
        );
        uploads.push({
          path: asset.path,
          size: asset.size,
          url: env.APP_ORIGIN + "/v1/uploads/" + ticket,
        });
      }
      await env.DB.batch(statements);
      return Response.json(
        {
          status: "pending",
          code: "upload_required",
          message: `Upload ${uploads.length} file${uploads.length === 1 ? "" : "s"}, then repeat this request.`,
          next_action: generated
            ? "PUT the raw bytes of each file to its url. Then send this request again with the retry_key from this answer."
            : "PUT the raw bytes of each file to its url. Then send this request again with the same retry_key.",
          ...(generated && { retry_key: key }),
          uploads,
        },
        { status: 202, headers: { "Cache-Control": "no-store" } },
      );
    }
    for (const [digest, body] of data.bodies)
      await env.FILES.put(resource + "/" + digest, body);
    const statements = [];
    const now = Date.now();
    if (token)
      statements.push(
        env.DB.prepare(
          "INSERT INTO plops(id,write_hash,expires,slug,created) VALUES(?,?,?,?,?)",
        ).bind(resource, await hash(token), expires, slug, now),
      );
    statements.push(
      env.DB.prepare(
        "INSERT INTO plop_versions(id,version,title,entry,manifest,retry_hash,committed) VALUES(?,?,?,?,?,?,?)",
      ).bind(resource, version, name, entry, manifest, retry, now),
    );
    statements.push(
      env.DB.prepare("DELETE FROM uploads WHERE id=?").bind(resource),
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
  const url = env.APP_ORIGIN + "/" + slug;
  // An update repeats no token. The note says where the token is, so a
  // client does not look for a new one in this response.
  const note = token
    ? "Keep it private. It stays valid for every later version. Update responses do not repeat it."
    : current
      ? "Not sent again. Keep using the write_token from the first publish. It stays valid for every later version."
      : "Not sent again, because the first publish was more than 15 minutes ago. Keep using the write_token from the first answer.";
  return Response.json(
    {
      status: "ready",
      id: resource,
      title: name,
      url,
      // The same file list with stored digests, for a client that checks
      // its upload without a browser.
      verify_url: url + ".json",
      version,
      expires_at: new Date(expires).toISOString(),
      write_token: token,
      write_token_note: note,
      files: data.assets,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Moves the expiry of a Plop to now plus the usual lifetime. The write
 * token is the only key. No Plop lives longer than `max_days` after its
 * first publish.
 */
export async function extend(env: Env, input: Record<string, unknown>) {
  const current = await owned(env, input);
  if (!current) return missing();
  const now = Date.now();
  const limit = current.created + limits.max_days * 86400000;
  const expires = Math.min(now + limits.hours * 3600000, limit);
  const dates = {
    expires_at: new Date(current.expires).toISOString(),
    max_expires_at: new Date(limit).toISOString(),
  };
  if (expires <= current.expires)
    return Response.json(
      {
        code: "max_lifetime",
        message: `This Plop already lives as long as it can. A Plop expires at most ${limits.max_days} days after its first publish.`,
        next_action:
          "Publish the files as a new Plop and send the user the new link.",
        docs_url: "/SKILL.md",
        ...dates,
      },
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  // The condition keeps a takedown or a concurrent expiry in place.
  const changed = await env.DB.prepare(
    "UPDATE plops SET expires=? WHERE id=? AND expires=? RETURNING id",
  )
    .bind(expires, current.id, current.expires)
    .first();
  if (!changed)
    return error(409, "concurrent", "Concurrent change.", "Try again.");
  await env.ROOM.getByName(current.id).extend(expires);
  return Response.json(
    {
      status: "ready",
      id: current.id,
      url: env.APP_ORIGIN + "/" + current.slug,
      version: current.version,
      expires_at: new Date(expires).toISOString(),
      max_expires_at: dates.max_expires_at,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Deletes a Plop now: every version, every stored file and every pending
 * upload. The write token is the only key.
 */
export async function remove(env: Env, input: Record<string, unknown>) {
  const current = await owned(env, input);
  if (!current) return missing();
  // Hide first. If a later step fails, the Plop stays hidden and the
  // cleanup job finishes the work.
  const hidden = await env.DB.prepare(
    "UPDATE plops SET expires=0 WHERE id=? AND expires>0 RETURNING id",
  )
    .bind(current.id)
    .first();
  if (!hidden) return missing();
  await env.ROOM.getByName(current.id).close();
  await purge(env, current.id, Date.now());
  return Response.json(
    {
      status: "deleted",
      id: current.id,
      url: env.APP_ORIGIN + "/" + current.slug,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** Deletes the files and rows of a Plop that expired at or before `now`. */
export async function purge(env: Env, id: string, now: number) {
  for (;;) {
    const list = await env.FILES.list({ prefix: id + "/" });
    if (list.objects.length)
      await env.FILES.delete(list.objects.map((o) => o.key));
    if (!list.truncated) break;
  }
  const gone = await env.DB.prepare(
    "SELECT 1 FROM plops WHERE id=? AND expires<=?",
  )
    .bind(id, now)
    .first();
  if (!gone) return;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM uploads WHERE id=?").bind(id),
    env.DB.prepare("DELETE FROM plop_versions WHERE id=?").bind(id),
    env.DB.prepare("DELETE FROM plops WHERE id=? AND expires<=?").bind(id, now),
  ]);
}

async function derivedId(secret: string, key: string) {
  const h = await hmac(secret, "id:" + key);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Counts one request in a bucket for each network and hour. */
async function limited(env: Env, ip: string, kind: string, max: number) {
  const hour = Math.floor(Date.now() / 3600000);
  // The secret keeps a reader of the table from finding the addresses.
  const bucket = await hmac(
    env.PLOPLET_SECRET,
    kind + ":" + network(ip) + ":" + hour,
  );
  const hits = await env.DB.prepare(
    "INSERT INTO rate_buckets VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 RETURNING hits",
  )
    .bind(bucket, (hour + 1) * 3600000)
    .first<number>("hits");
  return !hits || hits > max;
}

/** Stores the bytes for one staged file after checking size and digest. */
export async function upload(env: Env, ticket: string, req: Request) {
  if (!/^[a-f0-9]{64}$/.test(ticket)) return missing();
  const row = await env.DB.prepare(
    "SELECT id,digest,size FROM uploads WHERE token_hash=? AND expires>?",
  )
    .bind(await hash(ticket), Date.now())
    .first<{ id: string; digest: string; size: number }>();
  if (!row) return missing();
  const declared = req.headers.get("Content-Length");
  if (declared !== null && Number(declared) !== row.size)
    return error(400, "size_mismatch", "Upload size does not match.");
  const uploaded = () =>
    Response.json(
      { status: "uploaded", sha256: row.digest },
      { headers: { "Cache-Control": "no-store" } },
    );
  // A repeated upload of stored bytes writes nothing.
  const stored = await env.FILES.head(row.id + "/" + row.digest);
  if (stored?.size === row.size) {
    await req.body?.cancel();
    return uploaded();
  }
  const bytes = new Uint8Array(row.size);
  let size = 0;
  const reader = req.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > row.size)
      return error(400, "size_mismatch", "Upload size does not match.");
    bytes.set(value, size);
    size += value.length;
  }
  if (size !== row.size)
    return error(400, "size_mismatch", "Upload size does not match.");
  if ((await hash(bytes)) !== row.digest)
    return error(
      400,
      "digest_mismatch",
      "Upload does not match its sha256.",
      "Send the exact file bytes.",
    );
  await env.FILES.put(row.id + "/" + row.digest, bytes);
  return uploaded();
}
