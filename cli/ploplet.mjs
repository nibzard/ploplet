#!/usr/bin/env node
// ABOUTME: Publishes a file or folder to an unlisted link, checks what the
// ABOUTME: server stores, and keeps the credentials of this machine private.
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { homedir, hostname } from "node:os";
import { basename, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as wait } from "node:timers/promises";

const usage = `Usage: ploplet <file-or-folder> [--title <text>] [--update <link>] [--extend] [--entry <path>] [--retry-key <key>] [--json] [--dry-run] [--include-sensitive]
       ploplet extend <link> [--json]
       ploplet delete <link> [--json]
       ploplet download <link> [--json]
       ploplet export <link> [--json]
       ploplet list [--json]
       ploplet login | logout [--json]
       ploplet keep <link> [--json]

Publish a file or folder to an unlisted link. The command then checks
that the server stores the same files, sizes and SHA-256 digests.
Standard output holds only the link.
  --title <text>   Give the Plop a title. Default: the entry file name.
  --update <link>  Add a version to a Plop that this machine published.
                   The version keeps the expiry of the Plop unless
                   --extend is also given. The link, its four names or
                   the id from \`list\` all work.
  --extend         With --update, also set the expiry to 72 hours from
                   now, up to 30 days after the first publish.
  --entry <path>   The file that the link opens. Default: index.html,
                   the only Markdown file, or the only file.
  --retry-key <key>
                   Reuse a private key (32-128 chars, e.g. a UUID) to
                   safely retry an interrupted publish without creating
                   a duplicate Plop.
  --json           Print structured JSON instead of plain text.
  --dry-run        List the files to publish. Send nothing and save nothing.
  --include-sensitive
                   Send files whose names suggest keys or passwords, for
                   example key.pem or secrets.json. The command refuses
                   them without this option.
  extend <link>    Set the expiry to 72 hours from now, up to 30 days
                   after the first publish.
  delete <link>    Delete every version and file of the Plop now.
  download <link>  Save a zip file with every version of the Plop here.
  export <link>    Print the private credential for a saved Plop so
                   another machine can update it via PLOPLET_WRITE_TOKEN.
                   This does not save the files. Use download for that.
  list             Show the Plops that this machine can update.
  login            Sign in with a browser. Each Plop that you publish from
                   this machine then belongs to your account.
  logout           End the access of this machine to your account.
  keep <link>      Keep a Plop in your account without an expiry. Needs
                   Pro. The command prints a private link to confirm.
  --version        Show the Ploplet version.

Environment:
  PLOPLET_URL          The server. Default: https://ploplet.xyz
  PLOPLET_HOME         The directory for update credentials.
                       Default: ~/.ploplet/<server host>
  PLOPLET_WRITE_TOKEN  Private write token or update key for a command
                       with a link, when this machine has no saved
                       credentials.`;

const limits = { files: 100, mib: 20, proMib: 100, inline: 30720 };
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const slugPattern = /^[a-z]{3,6}(?:-[a-z]{3,6}){3}$/;
const retryKeyPattern = /^[a-zA-Z0-9_-]{32,128}$/;
const media = /\.(png|jpe?g|gif|webp|avif|pdf|mp4|webm)$/i;
// Names that often hold keys, passwords or private data. Anyone with the
// link can read a published file, so the command asks for an option first.
const sensitive = (path) =>
  path
    .toLowerCase()
    .split("/")
    .some(
      (part) =>
        /^\.env(\.|$)/.test(part) ||
        /\.(pem|key|p12|pfx|jks|keystore|kdbx|ovpn|tfstate|sqlite3?|db|env)$/.test(
          part,
        ) ||
        /^id_(rsa|dsa|ecdsa|ed25519)$/.test(part) ||
        /(^|[-_.])(secrets?|credentials?|passwords?|passwd|tokens?|apikeys?|api[-_.]?keys?|private[-_.]?keys?|keys?)([-_.]|$)/.test(
          part,
        ),
    );
const decoder = new TextDecoder("utf8", { fatal: true, ignoreBOM: true });
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const count = (n, noun) => `${n} ${n === 1 ? noun : noun + "s"}`;
const usageError = (message) => Object.assign(Error(message), { usage: true });
const noEntry =
  "The server needs an entry file. Add a root index.html, keep one Markdown file, or publish one file.";
// The fields that a saved record needs when another client made the Plop.
const adopt =
  '{"url":"https://ploplet.xyz/<link>","write_token":"plp_w_...","version":1}';
// A hint repeats how this command started: from the npm package, or from a
// local file.
const script = process.argv[1] ?? "";
const program = /[/\\]node_modules[/\\]/.test(script)
  ? "npx -y ploplet"
  : `node ${/\s/.test(script) ? `"${script}"` : script}`;
const command = (root) =>
  `${root === "https://ploplet.xyz" ? "" : `PLOPLET_URL=${root} `}${program}`;

/** Gives the server part of an http or https link, or undefined. */
function origin(link) {
  try {
    const url = new URL(link);
    return /^https?:$/.test(url.protocol) ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/** Prints a result for a program: one JSON object on one line. */
const json = (value) => console.log(JSON.stringify(value));

/** The fields of a result that `--json` prints. */
const summary = (data) => ({
  id: data.id,
  url: data.url,
  version: data.version,
  expires_at: data.expires_at,
  ...(data.max_expires_at ? { max_expires_at: data.max_expires_at } : {}),
  ...(data.retention ? { retention: data.retention } : {}),
  ...(data.limits ? { limits: data.limits } : {}),
});

/** Gives the message of an error from the file system or the network. */
const detail = (e) => String(e?.message ?? e);

/** Tells whether a saved expiry is in the past on the clock of this machine. */
const past = (expires) =>
  typeof expires === "string" && Date.parse(expires) < Date.now();

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) return console.log(usage);
  if (args.includes("--version") || args.includes("-v"))
    return console.log(await version());
  if (typeof fetch !== "function")
    throw Error(
      `Ploplet needs Node.js 22.13 or later. This is Node.js ${process.version}.`,
    );
  const {
    source,
    update: ref,
    target,
    dryRun,
    extendAfter,
    retryKey,
    title,
    entry: chosen,
    asJson,
    includeSensitive,
  } = parse(args);
  const root = server();
  const envToken = process.env.PLOPLET_WRITE_TOKEN?.trim() || undefined;
  // Write tokens stay apart for each server.
  const dir =
    process.env.PLOPLET_HOME ||
    join(homedir(), ".ploplet", new URL(root).host.replace(/[^\w.-]/g, "_"));
  const account = await signedIn(dir, root);
  const place = { dir, root, envToken, account };
  if (source === "list") return list(place, asJson);
  if (source === "login") return login(place, asJson);
  if (source === "logout") return logout(place, asJson);
  if (Object.hasOwn(targetCommands, source))
    return targetCommands[source](place, target, asJson);
  if (!source) throw usageError("Give a file or folder to publish.");
  const resolved =
    ref === undefined ? undefined : await loadTarget(place, ref, true);
  const update = resolved?.id;
  // An update needs the write token of the first publish. An update
  // response repeats no token, so the saved token stays in the record.
  const previous = resolved?.record ?? {};
  const fromEnv = resolved?.fromEnv ?? false;
  // A publish of a signed-in machine makes a Plop of its account.
  const token = resolved ? resolved.token : account?.token;
  const { found, size } = await collect(
    source,
    !token || token.startsWith("plp_w_") ? limits.mib : limits.proMib,
  );
  if (!found.length)
    throw Error(
      `There is no file to publish in ${source}. The command skips each name that starts with a dot, and it skips node_modules.`,
    );
  if (chosen !== undefined && !found.some((f) => f.path === chosen))
    throw Error(
      `There is no file ${chosen} in ${source}. --entry takes a path inside the folder, for example index.html or docs/report.md.`,
    );
  const entry = chosen ?? entryFile(found);
  const job = {
    root,
    dir,
    found,
    update,
    previous,
    token,
    account,
    title,
    entry: chosen,
    retryKey,
  };
  const files = prepare(found, size > limits.inline);
  const flagged = found.map((f) => f.path).filter(sensitive);
  const guard =
    flagged.length && !includeSensitive
      ? Error(
          `These files may hold keys or passwords: ${flagged.slice(0, 5).join(", ")}${flagged.length > 5 ? ` and ${flagged.length - 5} more` : ""}. Anyone who has the link can read every published file. Leave them out of ${source}, or run again with --include-sensitive if the user asked to share them. The command sent nothing.`,
        )
      : undefined;
  if (dryRun)
    return plan({
      ...job,
      size,
      source,
      entry,
      flagged,
      guard,
      asJson,
      extendAfter,
      fromEnv,
    });
  if (guard) throw guard;
  // The server refuses both, so stop before it makes a Plop.
  if (!entry) throw Error(noEntry);
  // A lost write token costs each later version. Make sure that this
  // machine can save it before the server makes a Plop. When updating with
  // PLOPLET_WRITE_TOKEN or an account, this machine saves no record.
  const made = fromEnv ? false : await writable(dir);
  let data;
  try {
    data = await publish(job, files);
  } catch (e) {
    // A publish that fails leaves no new directory.
    if (made) await remove(dir);
    throw e;
  }
  const location = join(dir, `${data.id}.json`);
  let record = {
    ...previous,
    ...data,
    // The record names its account. The credential stays in its own file.
    ...(!update && account ? { account: account.account } : {}),
    verified: false,
  };
  let unsaved;
  // Save before the check. A failed check must not cost the credentials.
  if (!fromEnv) {
    try {
      await store(location, record);
    } catch (e) {
      unsaved = e;
    }
  }
  const problem = await verify(data, found);
  // The saved result of the check is what `ploplet list` shows. The
  // credentials are safe at this point, so this save can fail with no loss.
  if (!problem && !unsaved && !fromEnv) {
    record = { ...record, verified: true };
    await store(location, record).catch((e) =>
      console.error(
        `This machine cannot save the result of the check: ${detail(e)}. \`ploplet list\` shows this Plop as "check failed".`,
      ),
    );
  }
  if (problem && !unsaved)
    throw Error(
      `The server reports version ${data.version} as ready, but the check failed: ${problem}.${fromEnv ? "" : ` Update credentials are saved in ${location}.`} Publish a corrected version with: ${command(root)} ${source} --update ${data.url}`,
    );
  if (unsaved) {
    // The Plop is live. Its link goes to standard error only, because this
    // machine cannot update the Plop.
    console.error(
      `This machine cannot save the update credentials: ${detail(unsaved)}. Check that ${dir} is writable, or set PLOPLET_HOME to a directory that only your user can read.`,
    );
    console.error(`Live link, not on standard output: ${data.url}`);
    throw Error(
      problem
        ? `The server reports version ${data.version} as ready, but the check failed: ${problem}. The update credentials are not saved, so this machine cannot publish a corrected version.`
        : `The server holds version ${data.version}, but the update credentials are not saved on this machine. This machine cannot update the Plop.`,
    );
  }
  let extended = false;
  if (update && extendAfter) {
    const { response, data: ext } = await requestExtend(root, data.id, token);
    const ok = isReadyExtend(response, ext, data.id);
    if (
      ok ||
      (ext.code === "max_lifetime" && typeof ext.expires_at === "string")
    ) {
      data = {
        ...data,
        expires_at: ext.expires_at,
        ...(ext.max_expires_at ? { max_expires_at: ext.max_expires_at } : {}),
      };
      if (!fromEnv)
        await store(location, { ...record, expires_at: ext.expires_at }).catch(
          () => {},
        );
      if (ok) extended = true;
      else
        console.error(
          `Note: ${data.url} already expires at ${formatExpiry(ext.expires_at)} (latest possible expiry).`,
        );
    } else {
      console.error(
        `Warning: version ${data.version} is live, but extending the expiry failed: ${reason(ext, response?.status, root)}`,
      );
    }
  }
  const expires = formatExpiry(data.expires_at);
  const expiry =
    data.expires_at === null
      ? " · Permanent"
      : expires
        ? ` · Expires ${expires}`
        : "";
  const action = update
    ? extended
      ? "Updated, verified and extended"
      : "Updated and verified"
    : "Published and verified";
  console.error(`✓ ${action} · ${count(found.length, "file")}${expiry}\n`);
  // An update keeps the expiry, so a late update can have little time.
  const left = Date.parse(data.expires_at) - Date.now();
  if (update && !extendAfter && left < 24 * 3600000)
    console.error(
      `The Plop expires in ${count(Math.max(1, Math.round(left / 3600000)), "hour")}. To keep it 72 hours from now, run: ${command(root)} extend ${data.url}\n`,
    );
  // Standard output holds the link and nothing else.
  if (asJson) return json(summary(data));
  console.log(data.url);
}

/**
 * Finds the id of a saved Plop from its link, its four names or its id.
 * Only the records of this server count.
 */
async function resolve(dir, root, ref) {
  if (idPattern.test(ref)) return ref;
  const slug = slugOf(root, ref);
  if (!slug) throw usageError(badReference(ref));
  for (const name of await readdir(dir).catch(() => [])) {
    if (!name.endsWith(".json") || !idPattern.test(name.slice(0, -5))) continue;
    try {
      const record = JSON.parse(await readFile(join(dir, name), "utf8"));
      const url = new URL(record.url);
      if (url.origin === origin(root) && url.pathname === `/${slug}`)
        return name.slice(0, -5);
    } catch {
      // `list` reports a damaged file. It holds no usable link here.
    }
  }
  throw Error(
    `This machine has no saved update credentials for ${slug}. Use the machine that published the Plop, or sign in with \`ploplet login\` if the Plop belongs to your account. \`ploplet list\` shows what this machine can update.`,
  );
}

const badReference = (ref) =>
  `Give the link of the Plop, for example https://ploplet.xyz/rayuka-kinato-sunaki-oneko, its four names, or its id from \`ploplet list\`. This is none of them: ${ref}`;

/** Extracts a slug from a link or four-word name for `root`, or undefined. */
function slugOf(root, ref) {
  let slug = ref;
  const from = origin(ref);
  if (from) {
    if (from !== origin(root))
      throw Error(
        `The link ${ref} is on ${from}, but this command talks to ${root}. To use that link, set PLOPLET_URL to ${from}.`,
      );
    slug = new URL(ref).pathname.slice(1).replace(/\.(?:json|md)$/, "");
  }
  return slugPattern.test(slug) ? slug : undefined;
}

/** The credential for a saved Plop: its own, or the one of its account. */
function tokenOf({ account }, record) {
  if (typeof record.write_token === "string") return record.write_token;
  if (account) return account.token;
  throw Error(
    `${record.url} belongs to an account, and this machine is not signed in. Run \`ploplet login\` first.`,
  );
}

/**
 * Loads the id and the credential for a Plop reference. Prefers saved local
 * credentials; falls back to PLOPLET_WRITE_TOKEN, then to the account
 * (fetching `<link>.json` when a link/slug is given so updates know the
 * current version). `fromEnv` is true when this machine has no record.
 */
async function loadTarget(place, ref, needVersion) {
  const { dir, root, envToken, account } = place;
  const token = envToken ?? account?.token;
  const local = async () => {
    const id = await resolve(dir, root, ref);
    const record = await saved(dir, id, root);
    return { id, record, token: tokenOf(place, record), fromEnv: false };
  };
  if (!token) return local();
  // If a valid local record already exists for this ref, keep using it
  // (but allow another credential when none is saved).
  try {
    return await local();
  } catch (localErr) {
    // Only fall back when the local record is missing; surface wrong-server
    // or bad-reference errors immediately.
    if (localErr.usage || /talks to /.test(localErr.message)) throw localErr;
  }
  if (idPattern.test(ref)) {
    if (needVersion)
      throw Error(
        `This machine has no saved record of ${ref}. Pass the Plop link, not its id, so this command can read the current version.`,
      );
    return { id: ref, record: {}, token, fromEnv: true };
  }
  const slug = slugOf(root, ref);
  if (!slug) throw usageError(badReference(ref));
  const url = `${root}/${slug}`;
  const read = (headers) =>
    request(`${url}.json`, {
      headers: { Accept: "application/json", ...headers },
    });
  let { response, data: meta } = await read({});
  // Only a Plop with a password needs the credential for a read.
  if (response?.status === 401)
    ({ response, data: meta } = await read({
      Authorization: `Bearer ${token}`,
    }));
  if (
    !response?.ok ||
    !idPattern.test(meta.id ?? "") ||
    !Number.isInteger(meta.version)
  )
    throw Error(
      `Could not read ${url}.json to resolve the Plop: ${reason(meta, response?.status, root)}`,
    );
  return {
    id: meta.id,
    record: {
      url,
      version: meta.version,
      title: typeof meta.title === "string" ? meta.title : undefined,
      expires_at: meta.expires_at === null ? null : textOf(meta.expires_at),
    },
    token,
    fromEnv: true,
  };
}

const textOf = (value) => (typeof value === "string" ? value : undefined);

/** Prints the private credential of a saved Plop. */
async function exportToken({ dir, root }, ref, asJson) {
  if (!ref) throw usageError("Give the link of the Plop to export.");
  const id = await resolve(dir, root, ref);
  const record = await saved(dir, id, root);
  if (typeof record.write_token !== "string")
    throw Error(
      `${record.url} belongs to an account, so it has no write token. Make an update key for it on ${root}/dashboard/plops/${id}. To save its files, run: ${command(root)} download ${record.url}`,
    );
  console.error(
    record.write_token.startsWith("plp_k_")
      ? "Warning: keep this update key private. Anyone with it can update, extend or download this Plop. Use it on another machine via PLOPLET_WRITE_TOKEN."
      : "Warning: keep this write token private. Anyone with it can update, extend or delete this Plop. Use it on another machine via PLOPLET_WRITE_TOKEN.",
  );
  if (asJson)
    return json({
      id,
      url: record.url,
      write_token: record.write_token,
      version: record.version,
      expires_at: record.expires_at,
    });
  console.log(record.write_token);
}

/**
 * Sends an HTTP request with one automatic network retry and parses JSON.
 * The time limit is 30 seconds, plus 1 second for each 100 KB in `size`.
 */
async function request(url, init, size = 0) {
  const send = () =>
    fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(30000 + Math.ceil(size / 100)),
      ...init,
    });
  const response = await send()
    .catch(send)
    .catch(() => undefined);
  return { response, data: await answer(response) };
}

const postJson = (url, body) =>
  request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const isReadyExtend = (response, data, id) =>
  Boolean(
    response?.ok &&
    data.status === "ready" &&
    data.id === id &&
    // A permanent Plop has no expiry to move.
    (typeof data.expires_at === "string" || data.expires_at === null),
  );

/** Sends POST /v1/extend with one automatic network retry. */
const requestExtend = (root, id, writeToken) =>
  postJson(`${root}/v1/extend`, { id, write_token: writeToken });

/** Deletes a saved Plop on the server, then the saved record. */
async function destroy(place, ref, asJson) {
  const { dir, root, account } = place;
  if (!ref) throw usageError("Give the link of the Plop to delete.");
  const target = await loadTarget(place, ref, false);
  const { id, record: previous, fromEnv } = target;
  const name = previous.url ?? id;
  let { token } = target;
  // An update key cannot delete a Plop. Its account can.
  if (token.startsWith("plp_k_")) {
    if (!account)
      throw Error(
        `${name} belongs to an account, and an update key cannot delete it. Delete it on ${root}/dashboard/plops/${id}, or run \`ploplet login\` first.`,
      );
    token = account.token;
  }
  const { response, data } = await postJson(`${root}/v1/delete`, {
    id,
    write_token: token,
  });
  if (!response?.ok || data.status !== "deleted" || data.id !== id) {
    let text = `Delete of ${name} failed: ${reason(data, response?.status, root)}`;
    if (data.code === "not_found")
      text += ` The Plop may have expired, or an earlier delete may have finished. Open ${name} to check that it is gone.${fromEnv ? "" : ` The saved file ${join(dir, `${id}.json`)} stays.`}`;
    throw Error(text);
  }
  // The token has no use now, so the record goes.
  if (!fromEnv) {
    try {
      await rm(join(dir, `${id}.json`), { force: true });
    } catch (e) {
      console.error(
        `Note: the Plop was deleted on the server, but its local record could not be removed (${detail(e)}).`,
      );
    }
  }
  console.error(`✓ Deleted · ${name} and all its versions no longer work\n`);
  if (asJson) json({ status: "deleted", id, url: data.url ?? previous.url });
}

/** Moves the expiry of a saved Plop to 72 hours from now. */
async function extend(place, ref, asJson) {
  const { dir, root } = place;
  if (!ref) throw usageError("Give the link of the Plop to extend.");
  const target = await loadTarget(place, ref, false);
  const { id, record: previous, fromEnv } = target;
  const { response, data } = await requestExtend(root, id, target.token);
  const location = join(dir, `${id}.json`);
  const name = previous.url ?? id;
  if (data.code === "max_lifetime" && typeof data.expires_at === "string") {
    // The saved expiry follows the server, so `list` stays right.
    if (!fromEnv)
      await store(location, { ...previous, expires_at: data.expires_at }).catch(
        () => {},
      );
    const said =
      typeof data.message === "string" && data.message
        ? ` ${data.message}`
        : "";
    throw Error(
      `${name} already expires at ${formatExpiry(data.expires_at)}. That is the latest expiry:${said} To share the files after that, publish them again for a new link.`,
    );
  }
  if (!isReadyExtend(response, data, id)) {
    let text = `Extend of ${name} failed: ${reason(data, response?.status, root)}`;
    if (data.code === "not_found")
      text += ` The Plop may have expired${typeof previous.expires_at === "string" ? ` (the saved expiry is ${previous.expires_at})` : ""}. An expired Plop cannot come back. Publish the files again for a new link.`;
    throw Error(text);
  }
  if (!fromEnv) {
    try {
      await store(location, { ...previous, expires_at: data.expires_at });
    } catch (e) {
      console.error(
        `Note: the Plop was extended on the server, but its local record could not be updated (${detail(e)}).`,
      );
    }
  }
  const limit = formatExpiry(data.max_expires_at);
  console.error(
    data.expires_at === null
      ? "✓ Permanent · This Plop does not expire\n"
      : `✓ Extended · Expires ${formatExpiry(data.expires_at)}${limit ? ` · Latest possible expiry ${limit}` : ""}\n`,
  );
  if (asJson) return json(summary(data));
  console.log(data.url ?? previous.url);
}

/** Saves every version of a Plop as one zip file in the current folder. */
async function download(place, ref, asJson) {
  const { root } = place;
  if (!ref) throw usageError("Give the link of the Plop to download.");
  const { id, record, token } = await loadTarget(place, ref, false);
  const name = record.url ?? id;
  const file = `${basename(new URL(name, root).pathname)}.zip`;
  const taken = Error(`${file} is here already. Move it, then run again.`);
  if (await lstat(file).catch(() => null)) throw taken;
  // The limit covers the start of the answer. A large archive takes longer.
  const start = new AbortController();
  const timer = setTimeout(() => start.abort(), 60000);
  const response = await fetch(`${root}/v1/export`, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, write_token: token }),
    signal: start.signal,
  }).catch(() => undefined);
  clearTimeout(timer);
  if (!response?.ok || !response.body)
    throw Error(
      `Download of ${name} failed: ${reason(await answer(response), response?.status, root)}`,
    );
  // The name of a complete archive appears only when each byte is here.
  const part = `${file}.${randomUUID()}.part`;
  try {
    await pipeline(
      Readable.fromWeb(response.body),
      createWriteStream(part, { flags: "wx" }),
    );
    if (await lstat(file).catch(() => null)) throw taken;
    await rename(part, file);
  } catch (e) {
    await rm(part, { force: true }).catch(() => {});
    throw e === taken
      ? e
      : Error(`Download of ${name} stopped: ${detail(e)}. No file is saved.`);
  }
  const { size } = await lstat(file);
  console.error(`✓ Downloaded · every version of ${name} · ${size} bytes\n`);
  if (asJson) return json({ id, file, bytes: size });
  console.log(file);
}

/** The file of the account that this machine is signed in to. */
const accountFile = (dir) => join(dir, "account.json");

/** Reads the account of this machine for this server, or undefined. */
async function signedIn(dir, root) {
  const text = await readFile(accountFile(dir), "utf8").catch(() => "");
  try {
    const found = JSON.parse(text);
    // The credential goes only to the server that it was made for.
    return found.url === origin(root) &&
      typeof found.token === "string" &&
      origin(found.service)
      ? found
      : undefined;
  } catch {
    return undefined;
  }
}

/** Opens a page for a person at a terminal. The printed link always works. */
function browse(url) {
  if (!process.stderr.isTTY) return;
  const [file, ...args] =
    process.platform === "darwin"
      ? ["open", url]
      : process.platform === "win32"
        ? ["rundll32", "url.dll,FileProtocolHandler", url]
        : ["xdg-open", url];
  spawn(file, args, { stdio: "ignore", detached: true })
    .on("error", () => {})
    .unref();
}

const loopback = (url) =>
  ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);
const operations = "publish update status extend delete export";
const signInMinutes = 10;

/**
 * Waits on this machine for the browser that ends a sign-in. `open` gets
 * the address of this listener. The result is the code of the sign-in.
 */
async function callback(state, open) {
  let settle;
  const came = new Promise((done) => (settle = done));
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const ours =
      req.method === "GET" &&
      url.pathname === "/callback" &&
      url.searchParams.get("state") === state;
    res.writeHead(ours ? 200 : 404, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      Connection: "close",
    });
    res.end(
      ours
        ? "Go back to the command line. You can close this page.\n"
        : "Not found\n",
    );
    if (ours) settle(url.searchParams);
  });
  await new Promise((done, fail) =>
    server.once("error", fail).listen(0, "127.0.0.1", done),
  );
  const timer = setTimeout(settle, signInMinutes * 60000);
  try {
    const address = `http://127.0.0.1:${server.address().port}/callback`;
    open(address);
    const query = await came;
    const code = query?.get("code");
    if (!code)
      throw Error(
        query
          ? "The sign-in was cancelled in the browser. Nothing changed."
          : `No browser finished the sign-in in ${signInMinutes} minutes. Nothing changed. Run \`ploplet login\` again.`,
      );
    return { code, address };
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

/** Ends one credential at the account service. True when it ended. */
const revoke = async ({ service, token }) =>
  Boolean((await postJson(`${service}/oauth/revoke`, { token })).response?.ok);

/** Signs this machine in to an account, with the consent of its user. */
async function login({ dir, root, account: before }, asJson) {
  const { response, data } = await request(
    `${root}/.well-known/ploplet.json`,
    {},
  );
  if (!response?.ok)
    throw Error(`Sign-in failed: ${reason(data, response?.status, root)}`);
  const service = origin(data.account);
  if (!service || (service.startsWith("http:") && !loopback(service)))
    throw Error(`${root} has no accounts. You can publish without one.`);
  // Make sure that this machine can save the credential before it exists.
  await writable(dir);
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const host = hostname().replace(/[^\p{L}\p{N} ._()-]/gu, "-");
  const { code, address } = await callback(state, (address) => {
    const query = new URLSearchParams({
      product: "ploplet",
      redirect_uri: address,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      scope: operations,
      name: `Ploplet on ${host.slice(0, 40)}`,
    });
    const url = `${service}/cli/start?${query}`;
    console.error(
      `Open this link in a browser on this machine to sign in:\n\n${url}\n\nWaiting for the browser. The link works for ${signInMinutes} minutes.`,
    );
    browse(url);
  });
  const { response: given, data: grant } = await postJson(
    `${service}/oauth/token`,
    { code, verifier, redirect_uri: address },
  );
  if (!given?.ok || !textOf(grant.access_token) || !textOf(grant.account))
    throw Error(`Sign-in failed: ${reason(grant, given?.status, service)}`);
  const account = {
    url: origin(root),
    service,
    token: grant.access_token,
    account: grant.account,
    email: textOf(grant.email) ?? "",
  };
  try {
    await store(accountFile(dir), account);
  } catch (e) {
    // A credential that no file holds must not stay valid.
    await revoke(account);
    throw e;
  }
  // The credential of an earlier sign-in has no use now.
  if (before) await revoke(before);
  console.error(
    `✓ Signed in as ${account.email}\n\nEach Plop that you publish from this machine now belongs to this account. See them on ${root}/dashboard.`,
  );
  if (asJson) json({ status: "signed_in", email: account.email });
}

/** Ends the access of this machine to its account, then removes its file. */
async function logout({ dir, root, account }, asJson) {
  if (account) {
    if (!(await revoke(account)))
      throw Error(
        `The account service did not answer, so the access of this machine still works. Run \`ploplet logout\` again, or end the access on ${account.service}.`,
      );
    await rm(accountFile(dir), { force: true });
  }
  console.error(
    account
      ? `✓ Signed out of ${account.email}\n\nYour Plops stay live. A new Plop from this machine belongs to no account.`
      : `This machine is not signed in to ${root}.`,
  );
  if (asJson) json({ status: "signed_out" });
}

/**
 * Moves a Plop to an account, where it does not expire. A person confirms
 * it in a browser. The account then gives this machine an update key one
 * time. The saved claim lets a later run get that key after a slow payment.
 */
async function keep(place, ref, asJson) {
  const { dir, root, account } = place;
  if (!ref) throw usageError("Give the link of the Plop to keep.");
  const { id, record, token } = await loadTarget(place, ref, true);
  const byAccount = token === account?.token;
  await writable(dir);
  const location = join(dir, `${id}.json`);
  const base = {
    ...record,
    id,
    ...(byAccount ? { account: account.account } : { write_token: token }),
  };
  const ask = (body) => postJson(`${root}/v1/claim`, body);
  let claim = textOf(record.claim);
  let got = claim ? await ask({ ticket: claim }) : undefined;
  if (!got?.response?.ok) {
    got = await ask({ id, write_token: token });
    if (got.data.status === "open") {
      claim = textOf(got.data.url)?.match(/\/claim\/([\w-]{22})$/)?.[1];
      if (!claim) throw Error(`${root} sent no claim link.`);
      await store(location, { ...base, claim });
    } else if (got.data.status !== "kept")
      throw Error(
        `Keep of ${base.url} failed: ${reason(got.data, got.response?.status, root)}`,
      );
  }
  if (got.data.status !== "kept") {
    const url = `${root}/claim/${claim}`;
    console.error(
      `Open this private link in a browser to keep the Plop. Do not share it: the first account that uses it gets the Plop.\n\n${url}\n\nWaiting for the browser. The link works for 30 minutes.`,
    );
    browse(url);
    const until = Date.now() + 30 * 60000;
    for (let pause = 1000; ; pause = Math.min(5000, pause * 1.5)) {
      await wait(pause);
      got = await ask({ ticket: claim });
      if (got.data.status === "kept") break;
      if (got.data.code === "not_found")
        throw Error(
          `The link ended before an account kept the Plop. Run again: ${command(root)} keep ${base.url}`,
        );
      if (Date.now() > until)
        throw Error(
          `The Plop is not kept yet. When its payment is confirmed, run again: ${command(root)} keep ${base.url}`,
        );
    }
  }
  const { data } = got;
  const kept = {
    ...base,
    url: base.url,
    version: data.version,
    expires_at: null,
    retention: "permanent",
    // The limits of the temporary Plop. The next update gives the present ones.
    limits: undefined,
    claim: undefined,
    // The write token of an anonymous Plop ends when an account keeps it.
    ...(textOf(data.key) ? { write_token: data.key } : {}),
  };
  await store(location, kept).catch((e) => {
    throw Error(
      `${base.url} is permanent, but this machine cannot save its update key: ${detail(e)}. Make another key on ${root}/dashboard/plops/${id}.`,
    );
  });
  console.error("✓ Kept · Permanent\n");
  if (asJson) return json(summary(kept));
  console.log(kept.url);
}

function formatExpiry(value) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  return new Date(time).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

const boolFlags = {
  "--dry-run": "dryRun",
  "--json": "asJson",
  "--extend": "extendAfter",
  "--include-sensitive": "includeSensitive",
};
const valueFlags = [
  ["--title", "title", (v) => Boolean(v?.trim()), "--title needs a text."],
  ["--update", "update", Boolean, "--update needs a link."],
  ["--entry", "entry", Boolean, "--entry needs a path."],
  [
    "--retry-key",
    "retryKey",
    (v) => retryKeyPattern.test(v ?? ""),
    "--retry-key needs 32 to 128 letters, digits, - or _ (for example a UUID).",
  ],
];
const targetCommands = {
  extend,
  delete: destroy,
  export: exportToken,
  download,
  keep,
};
const soleCommands = ["list", "login", "logout"];

function parse(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    // An own property only: `constructor` and `toString` are file names too.
    if (Object.hasOwn(boolFlags, arg)) {
      options[boolFlags[arg]] = true;
      continue;
    }
    const spec = valueFlags.find(
      ([flag]) => arg === flag || arg.startsWith(flag + "="),
    );
    if (spec) {
      const [flag, key, valid, message] = spec;
      if (options[key] !== undefined)
        throw usageError(`Give ${flag} one time.`);
      const next = arg === flag ? args[++i] : arg.slice(flag.length + 1);
      if (arg === flag && next?.startsWith("--")) throw usageError(message);
      options[key] = next;
      if (!valid(options[key])) throw usageError(message);
    } else if (arg.startsWith("-"))
      throw usageError(
        arg.length > 1 && !arg.startsWith("--")
          ? `Unknown argument: ${arg} (use ./${arg} for a file name that starts with a dash).`
          : `Unknown argument: ${arg}`,
      );
    else if (options.source === undefined) options.source = arg;
    else if (
      Object.hasOwn(targetCommands, options.source) &&
      options.target === undefined
    )
      options.target = arg;
    // The first command line took the id as a second path.
    else if (options.update === undefined) options.update = arg;
    else throw usageError(`Unknown argument: ${arg}`);
  }
  const targeted = Object.hasOwn(targetCommands, options.source ?? "");
  const sole = soleCommands.includes(options.source);
  const subcommand = targeted || sole;
  if (
    sole &&
    (options.update !== undefined ||
      options.title !== undefined ||
      options.entry !== undefined ||
      options.dryRun ||
      options.includeSensitive)
  )
    throw usageError(`${options.source} takes only --json.`);
  if (targeted && options.update !== undefined)
    throw usageError(`${options.source} takes a link, not --update.`);
  if (options.extendAfter && (subcommand || options.update === undefined))
    throw usageError("--extend works with --update.");
  if (options.retryKey !== undefined && subcommand)
    throw usageError(`--retry-key cannot be used with ${options.source}.`);
  for (const ref of [options.update, options.target])
    if (
      ref !== undefined &&
      !idPattern.test(ref) &&
      !slugPattern.test(ref) &&
      !origin(ref)
    )
      throw usageError(badReference(ref));
  return options;
}

/** Reads PLOPLET_URL. The default is the public server. */
function server() {
  const value = (process.env.PLOPLET_URL || "https://ploplet.xyz").replace(
    /\/+$/,
    "",
  );
  let url;
  try {
    url = new URL(value);
  } catch {
    // The message below reports the problem.
  }
  if (!url || !/^https?:$/.test(url.protocol))
    throw Error(
      `PLOPLET_URL must be an http or https address. It is: ${value}`,
    );
  return value;
}

async function version() {
  const { version } = JSON.parse(
    await readFile(new URL("package.json", import.meta.url), "utf8"),
  );
  return version;
}

/** Lists the files to publish with the names that the server stores. */
async function collect(source, mib) {
  const found = [];
  let size = 0;
  async function visit(file, path) {
    const info = await lstat(file);
    if (info.isDirectory()) {
      for (const name of (await readdir(file)).sort()) {
        if (name.startsWith(".") || name === "node_modules") continue;
        await visit(join(file, name), path ? `${path}/${name}` : name);
      }
      return;
    }
    if (!info.isFile())
      throw Error(`Only regular files are supported: ${file}`);
    // The server normalizes each path to NFC.
    path = (path || basename(file)).normalize("NFC");
    if (/[\\?#%\p{Cc}\p{Cf}]/u.test(path) || path.length > 512)
      // JSON quotes show a control character as text.
      throw Error(
        `A link cannot carry this file name. Use 512 characters or fewer, with no ?, #, %, \\, control character or invisible format character: ${JSON.stringify(path)}`,
      );
    if (found.some((f) => f.path === path))
      throw Error(
        `Two files have the same name after Unicode normalization: ${path}`,
      );
    size += info.size;
    if (size > mib * 1024 * 1024 || found.length >= limits.files)
      throw Error(`Limit is ${limits.files} files and ${mib} MiB.`);
    const bytes = await readFile(file);
    found.push({ path, bytes, size: bytes.length, digest: sha256(bytes) });
  }
  try {
    await visit(source, "");
  } catch (e) {
    if (e.code === "ENOENT")
      throw Error(`There is no file or folder at ${source}.`);
    throw e;
  }
  return { found, size };
}

/** A small text or media file goes inline. Any other file goes by upload. */
function form({ path, bytes }) {
  if (media.test(path)) return { base64: bytes.toString("base64") };
  try {
    return decoder.decode(bytes);
  } catch {
    return undefined;
  }
}

/** Sets `form` on each file: what the request holds. No form means an upload. */
function prepare(found, staged) {
  const files = Object.create(null);
  for (const file of found) {
    file.form = staged ? undefined : form(file);
    files[file.path] = file.form ?? { sha256: file.digest, size: file.size };
  }
  return files;
}

/** Picks the entry file with the rule of the server, or returns null. */
function entryFile(found) {
  const paths = found.map((f) => f.path);
  const markdown = paths.filter((p) => p.endsWith(".md"));
  return paths.includes("index.html")
    ? "index.html"
    : markdown.length === 1
      ? markdown[0]
      : paths.length === 1
        ? paths[0]
        : null;
}

/** Prints what a publish sends. A dry run makes no request and writes no file. */
function plan({
  found,
  size,
  root,
  previous,
  update,
  source,
  entry,
  flagged,
  guard,
  asJson,
  extendAfter,
  fromEnv,
}) {
  const uploads = found.filter((f) => f.form === undefined).length;
  const expired = past(previous.expires_at);
  if (asJson) {
    json({
      dry_run: true,
      server: root,
      action: update ? "update" : "publish",
      ...(update
        ? {
            id: update,
            ...(previous.url ? { url: previous.url } : {}),
            current_version: previous.version,
            ...(typeof previous.expires_at === "string"
              ? { expires_at: previous.expires_at }
              : {}),
            extend: Boolean(extendAfter),
          }
        : {}),
      entry: entry ?? null,
      visibility: "unlisted",
      file_count: found.length,
      total_bytes: size,
      mode: uploads === found.length ? "staged" : uploads ? "mixed" : "inline",
      files: found.map((file) => ({
        path: file.path,
        size: file.size,
        sha256: file.digest,
        transport: file.form === undefined ? "upload" : "inline",
        sensitive: flagged.includes(file.path),
      })),
    });
  } else {
    const how =
      uploads === found.length
        ? "by staged upload"
        : uploads
          ? `inline, with ${count(uploads, "file")} by staged upload`
          : "inline";
    console.log(`Dry run: nothing is sent to ${root}.`);
    if (update)
      console.log(
        `Add a version to ${update}. ${fromEnv ? "The server has" : "This machine saved"} version ${previous.version}.${typeof previous.expires_at === "string" ? ` The Plop expires at ${previous.expires_at}.` : ""}${extendAfter ? " Expiry will be extended after update." : ""}`,
      );
    console.log(
      `Publish ${count(found.length, "file")}, ${size} bytes, ${how}.`,
    );
    console.log(`Entry file: ${entry ?? "none"}`);
    for (const file of found)
      console.log(
        `${String(file.size).padStart(10)}  ${file.path}${file.form === undefined ? "  (upload)" : ""}${flagged.includes(file.path) ? "  (sensitive)" : ""}`,
      );
  }
  // The clock of this machine is the only source here, so say that.
  if (expired)
    throw Error(
      `The saved expiry of this Plop is in the past on the clock of this machine, so the server refuses an update.${entry ? ` To publish the files as a new Plop, run: ${command(root)} ${source}` : ""}`,
    );
  if (!asJson && update)
    console.log(
      `Command: ${command(root)} ${source} --update ${previous.url ?? update}${extendAfter ? " --extend" : ""}`,
    );
  if (guard) throw guard;
  if (!entry) throw Error(noEntry);
}

/** Reads the update credentials that an earlier publish saved here. */
async function saved(dir, id, root) {
  const location = join(dir, `${id}.json`);
  const text = await readFile(location, "utf8").catch((e) => {
    if (e.code !== "ENOENT") throw e;
    throw Error(
      `This machine has no saved update credentials for ${id}. An update needs the write token from the first publish on this machine. \`ploplet list\` shows what this machine can update.`,
    );
  });
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw Error(`The saved file ${location} is not valid JSON.`);
  }
  // A Plop of an account has the name of that account and no write token.
  if (
    (typeof record?.write_token !== "string" &&
      typeof record?.account !== "string") ||
    !Number.isInteger(record.version)
  )
    throw Error(
      `The saved file ${location} has no write token or no version. To update a Plop that another client made, save ${adopt} in that file.`,
    );
  // The write token goes only to the server that the saved link names. One
  // directory can hold the Plops of more than one server.
  const from = origin(record.url);
  if (from !== origin(root))
    throw Error(
      from
        ? `The saved file ${location} holds a Plop of ${from}, but this command talks to ${root}. The command sends a write token only to its own server. To update that Plop, set PLOPLET_URL to ${from}.`
        : `The saved file ${location} has no link, so this command cannot tell which server made the Plop. It sends no write token. To update that Plop from this machine, add its link to that file: ${adopt}`,
    );
  return record;
}

/**
 * Makes sure that this machine can save a record here. Returns true when
 * it made the directory.
 */
async function writable(dir) {
  const probe = join(dir, `.${randomUUID()}`);
  let made;
  try {
    made = await mkdir(dir, { recursive: true, mode: 0o700 });
    // A directory can exist and still refuse a new file.
    await writeFile(probe, "", { mode: 0o600, flag: "wx" });
    await rm(probe);
  } catch (e) {
    // A publish that does not start leaves no new directory.
    if (made) await remove(dir);
    throw Error(
      `This command cannot save update credentials in ${dir}: ${detail(e)}. Without a saved write token, this machine cannot add a version later. Make that directory writable, or set PLOPLET_HOME to a directory that only your user can read. The command sent nothing.`,
    );
  }
  return made !== undefined;
}

/** Removes a new directory that is still empty. A record of another run stays. */
async function remove(dir) {
  try {
    if (!(await readdir(dir)).length) await rm(dir, { recursive: true });
  } catch {
    // A directory that stays is no problem after the message of the error.
  }
}

/** Saves a record. A reader sees the old record or the new one. */
async function store(location, record) {
  const temp = `${location}.${randomUUID()}`;
  try {
    await writeFile(temp, JSON.stringify(record), {
      mode: 0o600,
      flag: "wx",
    });
    await rename(temp, location);
  } catch (e) {
    // The temporary file holds the write token, so it does not stay.
    await rm(temp, { force: true }).catch(() => {});
    throw e;
  }
}

/** Runs the staged flow: describe, upload what the server needs, commit. */
async function publish(job, files) {
  const { root, found, update } = job;
  const payload = JSON.stringify({
    files,
    // --title wins. Otherwise an update keeps the title of the first
    // publish. A request with no title gets the name of the entry file.
    title:
      job.title ??
      (typeof job.previous.title === "string" ? job.previous.title : undefined),
    entry: job.entry,
    id: update,
    expected_version: job.previous.version,
    write_token: job.token,
    retry_key: job.retryKey ?? randomUUID(),
  });
  // A repeat sends the same retry key, so the server commits one version.
  const send = () => postJson(`${root}/v1/publish`, payload);
  let { response, data } = await send();
  if (response?.status === 202 && data.status === "pending") {
    const uploads = Array.isArray(data.uploads) ? data.uploads : [];
    const queue = uploads.map((item) => {
      const file = found.find((f) => f.path === item?.path);
      if (!file || typeof item?.url !== "string")
        // The answer can hold an upload address, so print the path only.
        throw Error(
          `The server asked for an upload of a file that this command did not send: ${JSON.stringify(item?.path)}.`,
        );
      return { item, file };
    });
    // The open uploads share one line, so each gets the time for all of them.
    const size = queue.reduce((sum, { file }) => sum + file.bytes.length, 0);
    let next = 0;
    const worker = async () => {
      while (next < queue.length) {
        const { item, file } = queue[next++];
        const { response: sent, data: err } = await request(
          item.url,
          { method: "PUT", body: file.bytes },
          size,
        );
        // An upload address holds a ticket, so the message shows its server
        // part only.
        if (!sent?.ok)
          throw Error(
            `Upload of ${item.path} failed: ${reason(
              err,
              sent?.status,
              origin(item.url) ?? "its upload address",
            )}`,
          );
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(12, queue.length) }, worker),
    );
    ({ response, data } = await send());
  }
  // Print no link unless the server commits a version.
  if (
    !response?.ok ||
    data.status !== "ready" ||
    typeof data.url !== "string" ||
    !/^https?:\/\/\S+$/.test(data.url) ||
    !idPattern.test(data.id ?? "") ||
    !Number.isInteger(data.version)
  )
    throw Error(refusal(data, response?.status, job));
  // An update changes one Plop. An answer with another id saves nothing.
  if (update !== undefined && data.id !== update)
    throw Error(
      `The server committed version ${data.version} of ${data.id}, not of ${update}. This command saves no record for it.`,
    );
  return data;
}

/** Reads a JSON answer. An answer that is not a JSON object reads as empty. */
async function answer(response) {
  const data = await response?.json().catch(() => null);
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}

/** Gives the message of an answer with its code, or a line for a status. */
function reason(data, status, where) {
  if (typeof data.message === "string" && data.message) {
    // The next step of the server is a part of the message.
    const step =
      typeof data.next_action === "string" && data.next_action
        ? ` ${data.next_action}`
        : "";
    // The code and the next step are strings in the contract. Another
    // type prints as an object, so only a string goes in the message.
    const code =
      typeof data.code === "string" && data.code ? ` [${data.code}]` : "";
    const text = `${data.message}${code}${step}`;
    return /[.!?\]]$/.test(text) ? text : `${text}.`;
  }
  return status === undefined
    ? `the server did not answer at ${where}. Use --retry-key <uuid> if retrying to avoid creating a duplicate Plop.`
    : `the server answered ${status} at ${where}.`;
}

/** Explains an answer that is not a committed version. */
function refusal(
  data,
  status,
  { root, dir, update, previous, token, account },
) {
  let text = reason(data, status, root);
  // The server gives one answer for each credential that it does not take.
  const ended =
    account && token === account.token && data.code === "not_found"
      ? " The sign-in of this machine may have ended. Run `ploplet login` again. To publish without an account, run `ploplet logout` first."
      : "";
  if (!update) text += ended;
  if (update) {
    text = `Update of ${update} failed: ${text}`;
    const location = join(dir, `${update}.json`);
    if (data.code === "stale")
      // The saved version does not change by itself, so each new run fails
      // again until the saved file follows the server.
      text += ` The saved file ${location} has version ${previous.version}, but the server is at another version. Another client can have added a version, or an earlier update can have lost its answer. Read ${previous.url}.json for the version on the server. Set "version" in that file to that number, then run the command again.`;
    if (data.code === "not_found")
      text += ` The Plop may have expired${typeof previous.expires_at === "string" ? ` (the saved expiry is ${previous.expires_at})` : ""}, or the saved token is not valid for it. \`ploplet list\` shows the saved Plops and their expiry.${ended}${previous.claim ? ` If an account kept the Plop, run \`ploplet keep ${previous.url}\` to get its update key.` : ""}`;
  }
  return text[0].toUpperCase() + text.slice(1);
}

/**
 * Compares the file list of the server with the local files. Returns a
 * problem, or undefined when the paths, sizes and digests match.
 */
async function verify(data, found) {
  // Read the viewer link with a suffix only. The server sends it as
  // verify_url. An older server omits it.
  const address =
    typeof data.verify_url === "string" && data.verify_url.startsWith(data.url)
      ? data.verify_url
      : `${data.url}.json`;
  // The query of a Plop with a password holds a key. No message shows it.
  const url = address.split("?")[0];
  const { response, data: meta } = await request(address, {
    headers: { Accept: "application/json" },
  });
  if (!response?.ok)
    return response
      ? `the server answered ${response.status} at ${url}`
      : `the server did not answer at ${url}`;
  if (!Object.keys(meta).length) return `${url} holds no file list`;
  if (meta.id !== data.id) return `${url} describes a different Plop`;
  if (meta.version !== data.version)
    return `the server shows version ${meta.version} at ${url}, not version ${data.version}`;
  const stored = Array.isArray(meta.files) ? meta.files : [];
  const byPath = new Map(stored.map((file) => [file?.path, file]));
  const problems = [];
  for (const { path, size, digest } of found) {
    const file = byPath.get(path);
    if (!file) problems.push(`${path} is not on the server`);
    else if (file.digest !== digest || file.size !== size)
      problems.push(`${path} has different bytes on the server`);
  }
  for (const file of stored)
    if (!found.some((f) => f.path === file?.path))
      problems.push(`${file?.path} is on the server but was not sent`);
  if (byPath.size !== stored.length)
    problems.push("the server lists a file twice");
  if (!problems.length) return;
  return `the files at ${url} do not match this upload: ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? `; and ${problems.length - 5} more` : ""}`;
}

/** Prints the Plops of this server, newest expiry first. No token is printed. */
async function list({ dir, root, account }, asJson) {
  const names = await readdir(dir).catch((e) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  const rows = [];
  const skipped = [];
  const here = origin(root);
  for (const name of names) {
    if (!name.endsWith(".json") || !idPattern.test(name.slice(0, -5))) continue;
    let record;
    // A damaged file does not stop the list.
    try {
      record = JSON.parse(await readFile(join(dir, name), "utf8"));
    } catch {
      // The checks below report the file.
    }
    // One directory can hold the Plops of more than one server. The write
    // tokens of the other servers stay in their files.
    if (typeof record?.url !== "string")
      skipped.push(`${name}: it holds no link.`);
    else if (origin(record.url) !== here)
      skipped.push(`${name}: it holds a Plop of another server.`);
    else
      rows.push({
        id: name.slice(0, -5),
        version: record.version,
        expires: record.expires_at,
        permanent: record.expires_at === null,
        url: record.url,
        // No result is in a record from a client before the check.
        checked:
          record.verified === true
            ? ""
            : record.verified === false
              ? "  (check failed)"
              : "  (not checked)",
      });
  }
  console.error(
    `${rows.length ? "Plops saved on this machine for" : "This machine has no saved Plops for"} ${root}.`,
  );
  if (rows.length)
    console.error(
      `To update, run ${command(root)} <file-or-folder> --update <link>`,
    );
  if (account)
    console.error(
      `Signed in as ${account.email}. Every Plop of the account is on ${root}/dashboard`,
    );
  for (const line of skipped) console.error(`Skipped ${line}`);
  rows.sort((a, b) => String(b.expires).localeCompare(String(a.expires)));
  if (asJson)
    return json(
      rows.map(({ id, version, expires, permanent, url, checked }) => ({
        id,
        url,
        version,
        expires_at: expires,
        expired: past(expires),
        permanent,
        verified: !checked,
      })),
    );
  for (const { id, version, expires, permanent, url, checked } of rows) {
    if (process.stdout.isTTY) {
      const when = formatExpiry(expires);
      const status = past(expires) ? "Expired" : "Expires";
      console.log(
        `\n${url}\nv${version}${permanent ? " · Permanent" : when ? ` · ${status} ${when}` : ""}${checked}\nID  ${id}`,
      );
      continue;
    }
    console.log(
      `${id}  v${version}  ${permanent ? "permanent" : (expires ?? "no expiry")}${past(expires) ? " (expired)" : ""}  ${url}${checked}`,
    );
  }
}

main().catch((e) => {
  console.error(e.usage ? `${e.message}\n\n${usage}` : e.message);
  process.exitCode = 1;
});
