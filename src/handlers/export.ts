// ABOUTME: Builds the archive of one Plop, or of every Plop that an account
// ABOUTME: owns: each version with its files at its paths, and a manifest.
// ABOUTME: The archive holds no credential. Export needs no paid plan.
import { error, missing } from "../core/ax";
import type { Asset } from "../core/r2";
import { archive, zipBytes, type Entry } from "../core/zip";
import type { Env } from "../index";
import type { Mark } from "../metrics";
import { waitUntil } from "cloudflare:workers";
import { expiresAt, limited, owned, rateLimited } from "./publish";

/** A Plop that an account owns, as the `plops` table stores it. */
export type Owned = {
  id: string;
  slug: string;
  created: number;
  updated: number;
  expires: number;
  permanent: number;
};
type Rev = {
  version: number;
  title: string;
  entry: string;
  manifest: string;
  committed: number;
};
/** An archive entry whose size is known before it opens. */
type Part = Entry & { size: number };
const encoder = new TextEncoder();
const when = (ms: number) => new Date(ms).toISOString();
const picked =
  "SELECT id,slug,created,updated,expires,permanent FROM plops WHERE ";

/**
 * Reads the versions of a Plop. It gives the record of the Plop for the
 * manifest, and one archive entry for each file of each version. `folder`
 * stands before each path when an archive holds more than one Plop.
 */
async function collected(env: Env, plop: Owned, folder: string) {
  const revs = await env.DB.prepare(
    "SELECT version,title,entry,manifest,committed FROM plop_versions WHERE id=? ORDER BY version",
  )
    .bind(plop.id)
    .all<Rev>();
  const latest = revs.results.at(-1)!;
  const entries: Part[] = [];
  const versions = revs.results.map((r) => ({
    version: r.version,
    title: r.title,
    entry: r.entry,
    committed: when(r.committed),
    files: (JSON.parse(r.manifest) as Asset[]).map((a) => {
      const zip = `v/${r.version}/${a.path}`;
      entries.push({
        name: folder + zip,
        time: r.committed,
        size: a.size,
        // A Plop stores a file once. Versions that share a file read the
        // same bytes.
        open: async () => {
          const file = await env.FILES.get(plop.id + "/" + a.digest);
          if (!file) throw new Error("export_file_missing");
          return file.body;
        },
      });
      return { path: a.path, sha256: a.digest, size: a.size, zip };
    }),
  }));
  return {
    record: {
      id: plop.id,
      slug: plop.slug,
      url: env.APP_ORIGIN + "/" + plop.slug,
      title: latest.title,
      version: latest.version,
      created: when(plop.created),
      updated: when(plop.updated),
      retention: plop.permanent ? "permanent" : "temporary",
      expires_at: expiresAt(plop),
      versions,
    },
    entries,
  };
}

/**
 * An archive holds at most this many files. Each file is one read from
 * storage, and Workers Paid lets one request read storage 10,000 times by
 * default. A Plop costs one more read for its versions.
 */
const mostFiles = 9000;
/** Exports per network and hour. An export streams every stored byte. */
const perHour = 30;
const tooMany = () => rateLimited("Export limit reached. Try again next hour.");

/**
 * The archive. It holds `manifest.json`, and one folder of files for each
 * Plop. `account` stands in the manifest when an account exports all its
 * Plops. An archive has a limit in bytes and in files. A larger export gets
 * an error in its place, before any byte leaves. `base` names the export
 * in its usage event, which `note` writes when the export ends.
 */
async function bundle(
  env: Env,
  plops: Owned[],
  account: object | null,
  name: string,
  base: Mark & { code: string },
  note: (m: Mark) => Promise<void>,
) {
  const began = Date.now();
  const entries: Part[] = [];
  const records: object[] = [];
  for (const plop of plops) {
    const part = await collected(env, plop, account ? plop.slug + "/" : "");
    records.push(part.record);
    entries.push(...part.entries);
  }
  // The header of each entry, its check, its record in the directory, and
  // the end of the directory.
  let bytes = 22;
  for (const entry of entries)
    bytes += entry.size + 88 + encoder.encode(entry.name).length * 2;
  const manifest = encoder.encode(
    JSON.stringify(
      {
        format: "ploplet-export/1",
        exported_at: when(began),
        account,
        plops: records,
      },
      null,
      2,
    ) + "\n",
  );
  entries.unshift({
    name: "manifest.json",
    time: began,
    size: manifest.length,
    open: async () => manifest,
  });
  const close = (ok: boolean, code: string) =>
    note({ ...base, ok, code, ms: Date.now() - began });
  const tooLarge =
    entries.length + plops.length > mostFiles ||
    bytes + manifest.length + 148 > zipBytes;
  if (tooLarge) {
    await close(false, "too_large");
    return error(
      413,
      "export_too_large",
      "This export is too large for one archive.",
      "Export one Plop at a time.",
    );
  }
  // The response is on its way when the archive ends, so the event needs
  // time of its own.
  const ended = (whole: boolean) =>
    waitUntil(close(whole, whole ? base.code : "incomplete"));
  return new Response(archive(entries, ended), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * The archive of one Plop for `POST /v1/export`. The write token, an update
 * key or the account of the Plop is the key, as for an update.
 */
export async function exportPlop(
  env: Env,
  ip: string,
  input: Record<string, unknown>,
  note: (m: Mark) => Promise<void>,
) {
  if (await limited(env, ip, "export", perHour)) return tooMany();
  const row = await owned(env, input, "export");
  if (!row || row instanceof Response) return row ?? missing();
  return bundle(
    env,
    [row],
    null,
    row.slug + ".zip",
    {
      event: "export",
      code: "plop",
      plop: row.id,
      plan: row.permanent ? "pro" : "free",
    },
    note,
  );
}

/**
 * The archive of one live Plop that `owner` owns, for a page of the
 * dashboard.
 */
export async function exportOwned(
  env: Env,
  ip: string,
  id: string,
  owner: string,
  note: (m: Mark) => Promise<void>,
) {
  if (await limited(env, ip, "export", perHour)) return tooMany();
  const row = await env.DB.prepare(
    picked + "id=? AND owner=? AND (permanent=1 OR expires>?)",
  )
    .bind(id, owner, Date.now())
    .first<Owned>();
  if (!row) return missing();
  return bundle(
    env,
    [row],
    null,
    row.slug + ".zip",
    {
      event: "export",
      code: "plop",
      account: owner,
      plop: id,
    },
    note,
  );
}

/**
 * The archive of every Plop that `owner` owns, with the details of the
 * account. A locked Plop and an expired Plop that is still in storage are
 * in it. The plan plays no role: export is free.
 */
export async function exportAll(
  env: Env,
  ip: string,
  owner: string,
  about: object,
  note: (m: Mark) => Promise<void>,
) {
  if (await limited(env, ip, "export", perHour)) return tooMany();
  const rows = await env.DB.prepare(picked + "owner=? ORDER BY updated DESC")
    .bind(owner)
    .all<Owned>();
  const day = new Date().toISOString().slice(0, 10);
  return bundle(
    env,
    rows.results,
    about,
    `ploplet-${day}.zip`,
    {
      event: "export",
      code: "all",
      account: owner,
    },
    note,
  );
}
