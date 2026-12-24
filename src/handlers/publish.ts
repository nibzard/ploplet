import { newSlug } from "../core/links";
import type { Env } from "../index";
import type { Event } from "../metrics";
import { error, missing, noStoreJson, title, limits } from "../core/ax";
import { hash, hmac, matches, network } from "../core/auth";
import { program, snapshot } from "../core/r2";

/** Called once for each change that a request made. */
type Done = (event: Event, id: string) => Promise<void>;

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
  /** 1 for a Plop that has no expiry. `expires` then has no meaning. */
  permanent: number;
  owner: string | null;
  updated: number;
  lock: string | null;
  grants: string;
  claim: string | null;
  claim_until: number | null;
  hold: number | null;
};
// A live Plop is permanent, or its expiry is in the future.
const alive = "(permanent=1 OR expires>?)";
/** The expiry of a Plop as an API gives it. Null when it is permanent. */
export const expiresAt = (row: { permanent: number; expires: number }) =>
  row.permanent ? null : new Date(row.expires).toISOString();
// An open viewer can still load an older version for this long after a
// newer one commits. After that, only the newest version serves.
export const supersededMs = 5 * 60000;
// A repeated create returns the write token for this long after the first
// publish. A lost answer comes back within minutes. A later repeat can
// come from someone who guessed the retry key.
const replayMs = 15 * 60000;
const select = `SELECT * FROM plops JOIN plop_versions USING(id) WHERE ${alive} AND `;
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
  done: Done,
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
    return rateLimited("Publish limit reached.");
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
    return noStoreJson(
      {
        code: "stale",
        message: "Expected version does not match.",
        current_version: current.version,
        next_action:
          "GET the Plop .json to read the current version, then retry with expected_version set to that number.",
        docs_url: "/http.md",
      },
      409,
    );
  const data =
    files && typeof files === "object" && !Array.isArray(files)
      ? await snapshot(files as Record<string, unknown>)
      : ({ error: "invalid_files" } as const);
  if ("error" in data) {
    const messages = {
      too_many_files: [
        `A version is limited to ${limits.files} files.`,
        "Reduce the bundle or check /v1/limits.",
      ],
      duplicate_path: [
        "Two file paths normalize to the same name.",
        "Use distinct relative paths.",
      ],
      invalid_path: [
        "One or more file paths are not valid relative paths.",
        "Use relative paths without .., ?, #, %, backslashes, or control characters.",
      ],
      invalid_files: [
        "Supply a map of relative paths to UTF-8 text or base64 objects for images and PDFs.",
        undefined,
      ],
    } as const;
    const [message, next] = messages[data.error];
    return error(400, data.error, message, next);
  }
  const runnable = data.assets.find((a) => program(a.path));
  if (runnable)
    return error(
      400,
      "blocked_type",
      `Ploplet does not host programs, installers, shortcuts, disk images or macro documents: ${runnable.path}`,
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
  const name =
    input.title === undefined && current
      ? current.title
      : title(input.title, entry);
  const manifest = JSON.stringify(data.assets);
  // An identical republish keeps the current version and inserts nothing.
  if (
    !old &&
    current &&
    manifest === current.manifest &&
    entry === current.entry &&
    name === current.title
  ) {
    const url = env.APP_ORIGIN + "/" + current.slug;
    return noStoreJson({
      status: "ready",
      id: current.id,
      title: current.title,
      url,
      verify_url: url + ".json",
      version: current.version,
      expires_at: expiresAt(current),
      write_token: undefined,
      write_token_note:
        "Not sent again. Keep using the write_token from the first publish. It stays valid for every later version.",
      files: data.assets,
    });
  }
  if (version > limits.versions)
    return error(409, "full", "Version limit reached.", "Create another item.");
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
    const ticketFor = (digest: string) =>
      hmac(secret, `upload:${key}:${entry}:${name}:${manifest}:${digest}`);
    const stagedNow = Date.now();
    const liveUploads = await env.DB.prepare(
      "SELECT token_hash FROM uploads WHERE id=? AND expires>?",
    )
      .bind(resource, stagedNow)
      .all<{ token_hash: string }>();
    const staging = liveUploads.results.length > 0;
    if (!current && staging) {
      const expected = new Set(
        await Promise.all(
          data.staged.map(async (a) => hash(await ticketFor(a.digest))),
        ),
      );
      if (liveUploads.results.some((r) => !expected.has(r.token_hash)))
        return error(
          409,
          "retry_conflict",
          "Retry key already used for a different request.",
        );
    }
    const absent = [];
    for (let i = 0; i < data.staged.length; i += 5) {
      const chunk = data.staged.slice(i, i + 5);
      const heads = await Promise.all(
        chunk.map((asset) => env.FILES.head(resource + "/" + asset.digest)),
      );
      for (let j = 0; j < chunk.length; j++)
        if (heads[j]?.size !== chunk[j].size) absent.push(chunk[j]);
    }
    if (
      !current &&
      !staging &&
      (await limited(env, ip, "create", limits.creates_per_hour))
    )
      return rateLimited("Creation limit reached.");
    if (absent.length) {
      // Count each pending file once, across every retry key of this Plop.
      const pending = await env.DB.prepare(
        "SELECT COUNT(*) AS files, COALESCE(SUM(size),0) AS bytes FROM (SELECT digest,size FROM uploads WHERE id=?1 AND expires>?2 UNION SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?3))",
      )
        .bind(
          resource,
          stagedNow,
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
      const until = stagedNow + limits.upload_hours * 3600000;
      const uploads = [];
      const statements = [];
      for (const asset of absent) {
        const ticket = await ticketFor(asset.digest);
        statements.push(
          env.DB.prepare(
            "INSERT INTO uploads VALUES(?,?,?,?,?) ON CONFLICT(token_hash) DO UPDATE SET expires=excluded.expires WHERE uploads.expires<=?",
          ).bind(
            await hash(ticket),
            resource,
            asset.digest,
            asset.size,
            until,
            stagedNow,
          ),
        );
        uploads.push({
          path: asset.path,
          size: asset.size,
          url: env.APP_ORIGIN + "/v1/uploads/" + ticket,
        });
      }
      await env.DB.batch(statements);
      return noStoreJson(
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
        202,
      );
    }
    const entries = [...data.bodies];
    for (let i = 0; i < entries.length; i += 5)
      await Promise.all(
        entries
          .slice(i, i + 5)
          .map(([digest, body]) => env.FILES.put(resource + "/" + digest, body)),
      );
    const now = Date.now();
    // If an expired Plop still holds this retry_hash (before cron cleans it),
    // purge it now so the create can proceed instead of looping on 409.
    if (!current) {
      const staleRetry = await env.DB.prepare(
        "SELECT plops.id FROM plops JOIN plop_versions USING(id) WHERE retry_hash=? AND permanent=0 AND expires<=?",
      )
        .bind(retry, now)
        .first<{ id: string }>();
      if (staleRetry) await purge(env, staleRetry.id, now);
    }
    const statements = [];
    if (token)
      statements.push(
        env.DB.prepare(
          "INSERT INTO plops(id,write_hash,expires,slug,created,updated) VALUES(?,?,?,?,?,?)",
        ).bind(resource, await hash(token), expires, slug, now, now),
      );
    if (current)
      statements.push(
        env.DB.prepare("UPDATE plops SET updated=? WHERE id=?").bind(now, resource),
      );
    statements.push(
      env.DB.prepare(
        "INSERT INTO plop_versions(id,version,title,entry,manifest,retry_hash,committed) VALUES(?,?,?,?,?,?,?)",
      ).bind(resource, version, name, entry, manifest, retry, now),
    );
    // Other pending files keep their rows. The rows hold the byte cap, and
    // the cleanup job uses them to delete files that no version needs.
    statements.push(
      env.DB.prepare(
        "DELETE FROM uploads WHERE id=? AND digest IN (SELECT json_extract(value,'$.digest') FROM json_each(?))",
      ).bind(resource, manifest),
    );
    try {
      await env.DB.batch(statements);
    } catch (e) {
      const gone = await dropIfGone(env, resource, [...data.bodies.keys()]);
      if (gone && current) return missing();
      if (String(e).includes("UNIQUE"))
        return error(
          409,
          "concurrent",
          "Concurrent publish.",
          "Retry with the same key.",
        );
      throw e;
    }
    // A delete can run between the first read and the commit.
    if (await dropIfGone(env, resource, [...data.bodies.keys()]))
      return missing();
  }
  if (current && !old) await env.ROOM.getByName(resource).notify(version);
  // A repeated request changes nothing, so it does not count.
  if (!old) await done(current ? "update" : "create", resource);
  const url = env.APP_ORIGIN + "/" + slug;
  // An update repeats no token. The note says where the token is, so a
  // client does not look for a new one in this response.
  const note = token
    ? "Keep it private. It stays valid for every later version. Update responses do not repeat it."
    : current
      ? "Not sent again. Keep using the write_token from the first publish. It stays valid for every later version."
      : "Not sent again, because the first publish was more than 15 minutes ago. Keep using the write_token from the first answer.";
  return noStoreJson({
    status: "ready",
    id: resource,
    title: name,
    url,
    // The same file list with stored digests, for a client that checks
    // its upload without a browser.
    verify_url: url + ".json",
    version,
    expires_at: current?.permanent ? null : new Date(expires).toISOString(),
    write_token: token,
    write_token_note: note,
    files: data.assets,
  });
}

/**
 * Moves the expiry of a Plop to now plus the usual lifetime. The write
 * token is the only key. No Plop lives longer than `max_days` after its
 * first publish.
 */
export async function extend(
  env: Env,
  input: Record<string, unknown>,
  done: Done,
) {
  const current = await owned(env, input);
  if (!current) return missing();
  const url = env.APP_ORIGIN + "/" + current.slug;
  if (current.permanent)
    return noStoreJson({
      status: "ready",
      id: current.id,
      url,
      version: current.version,
      expires_at: null,
      retention: "permanent",
    });
  const now = Date.now();
  const limit = current.created + limits.max_days * 86400000;
  const expires = Math.min(now + limits.hours * 3600000, limit);
  const dates = {
    expires_at: new Date(current.expires).toISOString(),
    max_expires_at: new Date(limit).toISOString(),
  };
  if (expires <= current.expires)
    return noStoreJson(
      {
        code: "max_lifetime",
        message: `This Plop already lives as long as it can. A Plop expires at most ${limits.max_days} days after its first publish.`,
        next_action:
          "Publish the files as a new Plop and send the user the new link.",
        docs_url: "/SKILL.md",
        ...dates,
      },
      409,
    );
  // The condition keeps a takedown or a concurrent expiry in place.
  const changed = await env.DB.prepare(
    "UPDATE plops SET expires=? WHERE id=? AND expires=? AND permanent=0 RETURNING id",
  )
    .bind(expires, current.id, current.expires)
    .first();
  if (!changed)
    return error(409, "concurrent", "Concurrent change.", "Try again.");
  await env.ROOM.getByName(current.id).extend(expires);
  await done("extend", current.id);
  return noStoreJson({
    status: "ready",
    id: current.id,
    url: env.APP_ORIGIN + "/" + current.slug,
    version: current.version,
    expires_at: new Date(expires).toISOString(),
    max_expires_at: dates.max_expires_at,
  });
}

/**
 * Deletes a Plop now: every version, every stored file and every pending
 * upload. The write token is the only key.
 */
export async function remove(
  env: Env,
  input: Record<string, unknown>,
  done: Done,
) {
  const current = await owned(env, input);
  if (!current) return missing();
  // Hide first. If a later step fails, the Plop stays hidden and the
  // cleanup job finishes the work.
  const hidden = await env.DB.prepare(
    "UPDATE plops SET expires=0, permanent=0 WHERE id=? AND (permanent=1 OR expires>0) RETURNING id",
  )
    .bind(current.id)
    .first();
  if (!hidden) return missing();
  await env.ROOM.getByName(current.id).close();
  await purge(env, current.id, Date.now());
  await done("delete", current.id);
  return noStoreJson({
    status: "deleted",
    id: current.id,
    url: env.APP_ORIGIN + "/" + current.slug,
  });
}

/** Deletes the files and rows of a Plop that expired at or before `now`. */
export async function purge(env: Env, id: string, now: number) {
  const expired = () =>
    env.DB.prepare(
      "SELECT 1 FROM plops WHERE id=? AND permanent=0 AND expires<=?",
    )
      .bind(id, now)
      .first();
  if (!(await expired())) return;
  // The upload rows go before the files. An upload that ends after this
  // finds no row and deletes its own bytes.
  await env.DB.prepare("DELETE FROM uploads WHERE id=?").bind(id).run();
  for (;;) {
    const list = await env.FILES.list({ prefix: id + "/" });
    if (list.objects.length)
      await env.FILES.delete(list.objects.map((o) => o.key));
    if (!list.truncated) break;
  }
  if (!(await expired())) return;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM plop_versions WHERE id=?").bind(id),
    env.DB.prepare(
      "DELETE FROM plops WHERE id=? AND permanent=0 AND expires<=?",
    ).bind(id, now),
  ]);
}

/** Deletes inline files that a publish wrote if its Plop is not live. */
async function dropIfGone(env: Env, id: string, digests: string[]) {
  const row = await env.DB.prepare(
    `SELECT 1 FROM plops WHERE id=? AND ${alive}`,
  )
    .bind(id, Date.now())
    .first();
  if (row) return false;
  if (digests.length) await env.FILES.delete(digests.map((d) => id + "/" + d));
  return true;
}

async function derivedId(secret: string, key: string) {
  const h = await hmac(secret, "id:" + key);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Counts one request in a bucket for each network and hour. */
export const limited = (env: Env, ip: string, kind: string, max: number) =>
  counted(env, kind + ":" + network(ip), max, 3600000);

function rateLimited(message: string) {
  const retryAfter = String(
    Math.max(1, Math.ceil((3600000 - (Date.now() % 3600000)) / 1000)),
  );
  const res = error(429, "limited", message, "Try again next hour.");
  const headers = new Headers(res.headers);
  headers.set("Retry-After", retryAfter);
  return new Response(res.body, { status: 429, headers });
}

/** Counts one use of `key` in the current period. True above `max`. */
export async function counted(
  env: Env,
  key: string,
  max: number,
  period: number,
) {
  if (max <= 0) return true;
  const slot = Math.floor(Date.now() / period);
  // The secret keeps a reader of the table from finding the addresses.
  const bucket = await hmac(env.PLOPLET_SECRET, key + ":" + slot);
  const hits = await env.DB.prepare(
    "INSERT INTO rate_buckets VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<? RETURNING hits",
  )
    .bind(bucket, (slot + 1) * period, max)
    .first<number>("hits");
  return !hits;
}

/** Releases one slot counted by `counted` in the current period. */
export async function uncount(env: Env, key: string, period: number) {
  const slot = Math.floor(Date.now() / period);
  const bucket = await hmac(env.PLOPLET_SECRET, key + ":" + slot);
  await env.DB.prepare(
    "UPDATE rate_buckets SET hits=hits-1 WHERE bucket=? AND hits>0",
  )
    .bind(bucket)
    .run();
}

/** Stores the bytes for one staged file after checking size and digest. */
export async function upload(env: Env, ticket: string, req: Request) {
  if (!/^[a-f0-9]{64}$/.test(ticket)) {
    await req.body?.cancel();
    return missing();
  }
  const row = await env.DB.prepare(
    "SELECT id,digest,size FROM uploads WHERE token_hash=? AND expires>?",
  )
    .bind(await hash(ticket), Date.now())
    .first<{ id: string; digest: string; size: number }>();
  if (!row) {
    await req.body?.cancel();
    return missing();
  }
  const declared = req.headers.get("Content-Length");
  if (declared !== null && Number(declared) !== row.size) {
    await req.body?.cancel();
    return error(400, "size_mismatch", "Upload size does not match.");
  }
  const uploaded = () =>
    noStoreJson({ status: "uploaded", sha256: row.digest });
  // A repeated upload of stored bytes writes nothing.
  const key = row.id + "/" + row.digest;
  const stored = await env.FILES.head(key);
  if (stored?.size === row.size) {
    await req.body?.cancel();
    return uploaded();
  }
  if (row.size && !req.body)
    return error(400, "size_mismatch", "Upload size does not match.");
  // The bytes stream to storage, so a slow or a large upload holds no
  // memory. R2 stores nothing if the length or the digest is wrong.
  try {
    await env.FILES.put(
      key,
      row.size
        ? req.body!.pipeThrough(new FixedLengthStream(row.size))
        : new Uint8Array(),
      { sha256: row.digest },
    );
  } catch (e) {
    if (/SHA-256|checksum/i.test(String(e)))
      return error(
        400,
        "digest_mismatch",
        "Upload does not match its sha256.",
        "Send the exact file bytes.",
      );
    if (/FixedLengthStream/.test(String(e)))
      return error(400, "size_mismatch", "Upload size does not match.");
    throw e;
  }
  // The Plop can be deleted, or the ticket can expire, during the upload.
  // Then no row leads the cleanup job to these bytes, so delete them here.
  const now = Date.now();
  const needed = await env.DB.prepare(
    `SELECT 1 WHERE EXISTS(SELECT 1 FROM uploads WHERE id=?1 AND digest=?2 AND expires>?3)
      OR EXISTS(SELECT 1 FROM plops JOIN plop_versions USING(id) WHERE id=?1 AND (permanent=1 OR expires>?3) AND instr(manifest,'"digest":"'||?2||'"')>0)`,
  )
    .bind(row.id, row.digest, now)
    .first();
  if (!needed) {
    await env.FILES.delete(key);
    return missing();
  }
  return uploaded();
}
