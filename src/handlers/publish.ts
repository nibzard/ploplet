// ABOUTME: Publishes, extends and deletes a Plop, stores its files, and
// ABOUTME: decides which credential may change it and which limits apply.
import { waitUntil } from "cloudflare:workers";
import { call } from "../core/account";
import { newSlug } from "../core/links";
import type { Env } from "../index";
import type { Event, Stored } from "../metrics";
import {
  error,
  missing,
  noStoreJson,
  title,
  limits,
  proLimits,
  type Limits,
} from "../core/ax";
import { hash, hmac, matches, network } from "../core/auth";
import { program, snapshot, type Asset } from "../core/r2";
import { accounts, coverage, paid } from "./account";
import { pass } from "./lock";

/** Called once for each change that a request made. */
type Done = (event: Event, id: string, stored?: Stored) => Promise<void>;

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
const newest = (env: Env, id: string) =>
  env.DB.prepare(select + "id=? ORDER BY version DESC LIMIT 1").bind(
    Date.now(),
    id,
  );
export const read = (env: Env, id: string) => newest(env, id).first<Version>();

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

/** An operation that a credential gives on a Plop. */
export type Op =
  "publish" | "update" | "status" | "extend" | "delete" | "export";
export type Actor =
  /** The token of the first publish of a Plop that nobody kept. */
  | { kind: "write" }
  /** An update key that the owner of a Plop made. */
  | { kind: "key" }
  /** A credential of an account, which the account Worker confirms. */
  | { kind: "agent"; account: string; ops: Op[] };
const keyOps: Op[] = ["update", "status", "extend", "export"];
const allOps: Op[] = ["publish", ...keyOps, "delete"];

/** The update keys of a Plop. Each has an identifier and the time of its making. */
const keys = (row: Version) =>
  JSON.parse(row.grants || "[]") as { id: string }[];

/**
 * Reads the credential of a request. The write token (`plp_w_`) and an
 * update key (`plp_k_`) belong to one Plop. An agent credential (`lwa_`)
 * belongs to an account. Null when the credential gives nothing. `"down"`
 * when the account Worker did not answer.
 */
export async function access(
  env: Env,
  input: Record<string, unknown>,
  row: Version | null,
): Promise<Actor | null | "down"> {
  const token = input.write_token;
  if (typeof token !== "string" || token.length > 256) return null;
  if (token.startsWith("lwa_")) {
    const a = accounts(env);
    if (!a) return null;
    const res = await call<{ account: unknown; ops: unknown }>(a, "agent", {
      token,
    });
    if (!res.ok) return res.status >= 500 ? "down" : null;
    return typeof res.value.account === "string" && Array.isArray(res.value.ops)
      ? {
          kind: "agent",
          account: res.value.account,
          ops: res.value.ops.filter((op): op is Op => allOps.includes(op)),
        }
      : null;
  }
  const key = token.match(/^plp_k_([a-f0-9]{16})_([a-f0-9]{64})$/);
  if (key) {
    if (!row || !keys(row).some((k) => k.id === key[1])) return null;
    return matches(
      key[2],
      await hmac(env.PLOPLET_SECRET, "key:" + row.id + ":" + key[1]),
    )
      ? { kind: "key" }
      : null;
  }
  return row && matches(await hash(token), row.write_hash)
    ? { kind: "write" }
    : null;
}

/** The answer when the account Worker did not confirm a credential. */
export const away = () =>
  error(
    503,
    "account_unavailable",
    "The account service does not answer now.",
    "Try again later.",
  );

/** Tells whether an actor may do one operation on a Plop. */
const may = (actor: Actor, row: Version | null, op: Op) =>
  actor.kind === "write"
    ? row !== null
    : actor.kind === "key"
      ? !!row?.owner && keyOps.includes(op)
      : !!row?.owner && row.owner === actor.account && actor.ops.includes(op);

/**
 * Reads the newest version of a Plop when `write_token` may do `op` on it.
 * A 503 answer stands in place of the row when the account Worker did not
 * confirm the credential.
 */
export async function owned(
  env: Env,
  input: Record<string, unknown>,
  op: Op = "status",
): Promise<Version | Response | null> {
  const { id } = input;
  const current = typeof id === "string" ? await read(env, id) : null;
  const actor = current && (await access(env, input, current));
  if (actor === "down") return away();
  return current && actor && may(actor, current, op) ? current : null;
}

type Scope = { owner: string | null; permanent: boolean; limits: Limits };

/**
 * Names the owner of a new version and its limits. A publish with an agent
 * credential makes a Plop of that account. The Plop is permanent when the
 * account has Pro. An update of a permanent Plop needs Pro, and an update
 * of a temporary one makes it permanent with Pro. An update key follows the
 * plan of the account that made it. Null when the actor may not publish on
 * this Plop.
 */
async function scopeOf(
  env: Env,
  actor: Actor,
  current: Version | null,
): Promise<Scope | Response | null> {
  const free: Scope = {
    owner: current?.owner ?? null,
    permanent: !!current?.permanent,
    limits,
  };
  if (actor.kind === "write") return free;
  if (current) {
    const { owner } = current;
    if (!owner) return null;
    if (
      actor.kind === "agent" &&
      (owner !== actor.account || !actor.ops.includes("update"))
    )
      return null;
    const pro: Scope = { owner, permanent: true, limits: proLimits };
    if (current.permanent) return (await paid(env, owner)) ?? pro;
    // A Plop that waits for its payment changes when the payment ends.
    return current.hold === null &&
      (await coverage(env, owner)).plan.state === "active"
      ? pro
      : free;
  }
  if (actor.kind === "key" || !actor.ops.includes("publish")) return null;
  const pro = (await coverage(env, actor.account)).plan.state === "active";
  return {
    owner: actor.account,
    permanent: pro,
    limits: pro ? proLimits : limits,
  };
}

/** The latest expiry that `extend` can give to a temporary Plop. */
const latest = (row: { created: number }) =>
  row.created + limits.max_days * 86400000;

/**
 * Tells a client how long a Plop lives, which limits its next version has,
 * and what the client can do next. `pro` is true when the owner of the Plop
 * has a confirmed Pro plan. Without it, this function reads the plan.
 */
export async function standing(
  env: Env,
  row: Pick<Version, "owner" | "permanent" | "expires" | "created" | "hold">,
  pro?: boolean,
) {
  const { owner, permanent, expires } = row;
  const held = row.hold !== null;
  pro ??= !!owner && (await coverage(env, owner)).plan.state === "active";
  const page = env.APP_ORIGIN + "/dashboard";
  const steps: string[] = [];
  if (permanent)
    steps.push(
      pro
        ? "The link stays live. Update it with the same credential."
        : `The link stays live. An update needs a confirmed Pro plan. The owner sees the plan at ${page}.`,
    );
  else {
    steps.push(
      expires < latest(row)
        ? "To keep the Plop longer, extend it before expires_at."
        : "The Plop is at its latest expiry. After expires_at, publish the files as a new Plop.",
    );
    if (held) steps.push(`It waits for a payment. The owner ends it at ${page}.`);
    else if (pro)
      steps.push(
        "The owner has Pro. Ploplet makes it permanent before expires_at. An update does that at once.",
      );
    else if (owner)
      steps.push(
        `With Pro, each Plop of the owner becomes permanent. The owner sees the plan at ${page}.`,
      );
    else if (accounts(env))
      steps.push(
        "To keep it without an expiry, send id and write_token to POST /v1/claim. Give the private link in the answer to the user only.",
      );
  }
  return {
    retention: permanent ? ("permanent" as const) : ("temporary" as const),
    expires_at: expiresAt(row),
    ...(!permanent && { max_expires_at: new Date(latest(row)).toISOString() }),
    limits: pro && !held ? proLimits : limits,
    next_action: steps.join(" "),
  };
}

/**
 * Makes a temporary Plop of an account permanent. The caller made sure that
 * the account has Pro. A Plop that expired, that a takedown hid, or that
 * waits for its payment stays as it is. True when the Plop is permanent.
 */
export async function persist(env: Env, row: Version) {
  if (row.permanent) return true;
  const { meta } = await env.DB.prepare(
    "UPDATE plops SET permanent=1 WHERE id=? AND owner=? AND hold IS NULL AND expires>?",
  )
    .bind(row.id, row.owner, Date.now())
    .run();
  // An open viewer reads that the Plop does not expire.
  if (meta.changes) await env.ROOM.getByName(row.id).notify(row.version);
  return meta.changes === 1;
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
  const secret = env.PLOPLET_SECRET;
  const retry = await hash("retry:" + key);
  // A new Plop takes its id from the retry key, so the pending call and
  // the commit after the uploads refer to the same storage prefix. The
  // secret keeps a client from computing the id or the token offline.
  const derived = await derivedId(secret, key);
  const started = Date.now();
  // One call reads all that the checks need. An update needs its newest
  // version. A new Plop needs the tickets of its uploads.
  const [hit, used, found] = await env.DB.batch<unknown>([
    await countStatement(
      env,
      "write:" + network(ip),
      limits.writes_per_hour,
      3600000,
    ),
    env.DB.prepare(
      "SELECT * FROM plops JOIN plop_versions USING(id) WHERE retry_hash=?",
    ).bind(retry),
    typeof id === "string"
      ? newest(env, id)
      : env.DB.prepare(
          "SELECT token_hash,expires FROM uploads WHERE id=?",
        ).bind(derived),
  ]);
  if (!hit.results.length) return rateLimited("Publish limit reached.");
  const holder = used.results[0] as Version | undefined;
  const old =
    holder && (holder.permanent || holder.expires > started)
      ? holder
      : undefined;
  const updating = id !== undefined;
  const current =
    typeof id === "string"
      ? ((found.results[0] as Version | undefined) ?? null)
      : null;
  // A create without a credential is anonymous. Each other request proves
  // its credential before it gets any information about the Plop.
  const actor =
    updating || write_token !== undefined
      ? await access(env, input, current)
      : ({ kind: "write" } as Actor);
  if (actor === "down") return away();
  if (!actor || (updating && !current)) return missing();
  const scope = await scopeOf(env, actor, current);
  if (!scope) return missing();
  if (scope instanceof Response) return scope;
  const state = {
    retention: scope.permanent
      ? ("permanent" as const)
      : ("temporary" as const),
    limits: scope.limits,
  };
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
  if (data.total > scope.limits.version_bytes)
    return error(
      413,
      "too_large",
      `A version is limited to ${scope.limits.version_bytes / 1048576} MiB.`,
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
    if (scope.permanent && !(await persist(env, current))) return missing();
    const url = env.APP_ORIGIN + "/" + current.slug;
    return noStoreJson({
      status: "ready",
      id: current.id,
      title: current.title,
      url,
      verify_url: await listing(env, url, current),
      version: current.version,
      ...state,
      expires_at: scope.permanent ? null : expiresAt(current),
      write_token: undefined,
      write_token_note: current?.owner
        ? "Not sent. A Plop of an account has no write token. Use the credential of the account or an update key."
        : "Not sent again. Keep using the write_token from the first publish. It stays valid for every later version.",
      files: data.assets,
    });
  }
  // The version number grows with each publish. The limit applies to the
  // versions that the Plop keeps, so a removed version makes room for one.
  // Up to the limit, the number of a version is its count.
  if (version > scope.limits.versions) {
    const kept = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM plop_versions WHERE id=?",
    )
      .bind(current!.id)
      .first<number>("n");
    if ((kept ?? 0) >= scope.limits.versions)
      return error(
        409,
        "full",
        "Version limit reached.",
        scope.owner
          ? "Export the Plop, or remove an old version on the dashboard, then publish again."
          : "Create another item.",
      );
  }
  const resource = current?.id ?? old?.id ?? derived;
  const slug = current ? current.slug : old ? old.slug : newSlug();
  // A Plop of an account has no write token. Its hash then matches no token.
  let token =
    current || scope.owner
      ? undefined
      : "plp_w_" + (await hmac(secret, "write:" + key));
  const created = current?.created ?? old?.created ?? Date.now();
  const expires =
    current?.expires ?? old?.expires ?? created + limits.hours * 3600000;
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
    // An expired Plop can still hold this retry key, before the cleanup job
    // deletes it. Its files have the same prefix, so delete them before this
    // publish stores any file.
    if (!current && holder) {
      // A claim can still save an expired Plop, so its files stay.
      if ((holder.claim_until ?? 0) > stagedNow)
        return error(
          409,
          "retry_conflict",
          "Retry key already used for a different request.",
          "Send the request again with a new retry_key.",
        );
      await purge(env, holder.id, stagedNow);
    }
    const tickets = current
      ? []
      : (found.results as { token_hash: string; expires: number }[]);
    const live = tickets.filter((t) => t.expires > stagedNow);
    const staging = live.length > 0;
    if (staging) {
      const expected = new Set(
        await Promise.all(
          data.staged.map(async (a) => hash(await ticketFor(a.digest))),
        ),
      );
      if (live.some((r) => !expected.has(r.token_hash)))
        return error(
          409,
          "retry_conflict",
          "Retry key already used for a different request.",
        );
    }
    // The files of the current version stay until the Plop expires.
    const stored = new Map<string, number>();
    if (current)
      for (const a of JSON.parse(current.manifest) as Asset[])
        stored.set(a.digest, a.size);
    const lacking = () =>
      data.staged.filter((a) => stored.get(a.digest) !== a.size);
    // A new Plop without a ticket has no stored file. An expired ticket stays
    // until the cleanup job deletes it together with its file.
    if ((current || tickets.length) && lacking().length)
      await addStored(env, resource, stored);
    const absent = lacking();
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
        pending.files > scope.limits.staged_files ||
        pending.bytes > scope.limits.staged_bytes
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
    const statements = [];
    // A Plop of an account gets no write token. Its hash then matches none.
    if (!current)
      statements.push(
        env.DB.prepare(
          "INSERT INTO plops(id,write_hash,expires,slug,created,updated,owner,permanent) VALUES(?,?,?,?,?,?,?,?)",
        ).bind(
          resource,
          await hash(token ?? crypto.randomUUID()),
          expires,
          slug,
          created,
          now,
          scope.owner,
          Number(scope.permanent),
        ),
      );
    if (current)
      statements.push(
        // A takedown sets `expires` to 0. A version does not bring it back.
        env.DB.prepare(
          "UPDATE plops SET updated=?, permanent=CASE WHEN expires>0 THEN ? ELSE permanent END WHERE id=?",
        ).bind(now, Number(scope.permanent), resource),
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
    // A delete can run between the first read and the commit of an update.
    // A new Plop has no version to delete before its first commit.
    if (current && (await dropIfGone(env, resource, [...data.bodies.keys()])))
      return missing();
  }
  // The version is committed, so a failure here does not fail the publish.
  // A viewer that misses the message reads the version when it reconnects.
  if (current && !old)
    waitUntil(
      env.ROOM.getByName(resource)
        .notify(version)
        .catch((err) => console.error("Notify failed:", resource, err)),
    );
  // A repeated request changes nothing, so it does not count.
  if (!old)
    await done(current ? "update" : "create", resource, {
      bytes: data.total,
      version,
      pro: scope.limits === proLimits,
    });
  const url = env.APP_ORIGIN + "/" + slug;
  // An update repeats no token. The note says where the token is, so a
  // client does not look for a new one in this response.
  const note = token
    ? "Keep it private. It stays valid for every later version. Update responses do not repeat it."
    : current
      ? "Not sent again. Keep using the write_token from the first publish. It stays valid for every later version."
      : "Not sent again, because the first publish was more than 15 minutes ago. Keep using the write_token from the first answer.";
  const ownedNote =
    "Not sent. A Plop of an account has no write token. Update it with the credential of the account, or with an update key from the dashboard.";
  return noStoreJson({
    status: "ready",
    id: resource,
    title: name,
    url,
    // The same file list with stored digests, for a client that checks
    // its upload without a browser.
    verify_url: await listing(env, url, current),
    version,
    ...(await standing(
      env,
      {
        owner: scope.owner,
        permanent: Number(scope.permanent),
        expires,
        created,
        hold: current?.hold ?? null,
      },
      scope.limits === proLimits,
    )),
    write_token: token,
    write_token_note: token ? note : scope.owner ? ownedNote : note,
    files: data.assets,
  });
}

/**
 * Moves the expiry of a Plop to now plus the usual lifetime. A permanent
 * Plop stays as it is. No other Plop lives longer than `max_days` after
 * its first publish.
 */
export async function extend(
  env: Env,
  input: Record<string, unknown>,
  done: Done,
) {
  const current = await owned(env, input, "extend");
  if (!current || current instanceof Response) return current ?? missing();
  const url = env.APP_ORIGIN + "/" + current.slug;
  if (current.permanent)
    return noStoreJson({
      status: "ready",
      id: current.id,
      url,
      version: current.version,
      ...(await standing(env, current)),
    });
  const now = Date.now();
  const limit = latest(current);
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
    url,
    version: current.version,
    ...(await standing(env, { ...current, expires })),
  });
}

/**
 * Deletes a Plop now: every version, every stored file and every pending
 * upload. The write token or the account of the Plop is the key.
 */
export async function remove(
  env: Env,
  input: Record<string, unknown>,
  done: Done,
) {
  const current = await owned(env, input, "delete");
  if (!current || current instanceof Response) return current ?? missing();
  const res = await discard(env, current);
  if (res.ok) await done("delete", current.id);
  return res;
}

/**
 * Deletes a Plop now, as `remove` does. The caller made sure who may
 * delete it. The dashboard deletes in this way, with its signed-in account.
 */
export async function discard(env: Env, current: Version) {
  // The account that started a checkout owns the Plop until it ends.
  if (current.hold !== null)
    return error(
      409,
      "checkout_open",
      "This Plop waits for a payment.",
      "Finish or wait for the payment on the dashboard, then delete it.",
    );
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
      // A claim that waits for its payment holds the Plop until `claim_until`.
      "SELECT 1 FROM plops WHERE id=? AND permanent=0 AND expires<=? AND (claim_until IS NULL OR claim_until<=?)",
    )
      .bind(id, now, now)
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

/** Adds the digest and the size of each stored file of a Plop to `sizes`. */
async function addStored(env: Env, id: string, sizes: Map<string, number>) {
  const prefix = id + "/";
  let cursor: string | undefined;
  do {
    const page = await env.FILES.list({ prefix, cursor });
    for (const { key, size } of page.objects)
      sizes.set(key.slice(prefix.length), size);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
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

/** The list of the stored files of a Plop, for a client that checks its upload. A client sends no cookie, so the address of a Plop with a password carries a pass. */
const listing = async (env: Env, url: string, row: Version | null) =>
  url + ".json" + (row?.lock ? "?k=" + (await pass(env, row)) : "");

/** The seconds until the current hour of the rate limits ends. At least one. */
export const hourLeft = () =>
  Math.max(1, Math.ceil((3600000 - (Date.now() % 3600000)) / 1000));

/** The answer of a limit per network and hour. */
export function rateLimited(message: string) {
  const retryAfter = String(hourLeft());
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
  return !(await (await countStatement(env, key, max, period)).first("hits"));
}

/** Counts one use of `key`. It returns no row when `max` is reached. */
async function countStatement(
  env: Env,
  key: string,
  max: number,
  period: number,
) {
  const slot = Math.floor(Date.now() / period);
  // The secret keeps a reader of the table from finding the addresses.
  const bucket = await hmac(env.PLOPLET_SECRET, key + ":" + slot);
  return env.DB.prepare(
    "INSERT INTO rate_buckets VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<? RETURNING hits",
  ).bind(bucket, (slot + 1) * period, max);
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
