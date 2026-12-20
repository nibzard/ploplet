#!/usr/bin/env node
// Ploplet command line: publish a file or folder to an unlisted link,
// check that the server stores the same files, keep the update
// credentials private, and list what this machine can update.
import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const usage = `Usage: ploplet <file-or-folder> [--title <text>] [--update <link>] [--entry <path>] [--json] [--dry-run] [--include-sensitive]
       ploplet extend <link> [--json]
       ploplet delete <link> [--json]
       ploplet list [--json]

Publish a file or folder to an unlisted link. The command then checks
that the server stores the same files, sizes and SHA-256 digests.
Standard output holds only the link.
  --title <text>   Give the Plop a title. Default: the entry file name.
  --update <link>  Add a version to a Plop that this machine published.
                   The version keeps the expiry of the Plop. The link,
                   its four names or the id from \`list\` all work.
  --entry <path>   The file that the link opens. Default: index.html,
                   the only Markdown file, or the only file.
  --json           Print id, url, version and expires_at as JSON.
  --dry-run        List the files to publish. Send nothing and save nothing.
  --include-sensitive
                   Send files whose names suggest keys or passwords, for
                   example key.pem or secrets.json. The command refuses
                   them without this option.
  extend <link>    Set the expiry to 72 hours from now, up to 30 days
                   after the first publish.
  delete <link>    Delete every version and file of the Plop now.
  list             Show the Plops that this machine can update.
  --version        Show the Ploplet version.

Environment:
  PLOPLET_URL    The server. Default: https://ploplet.xyz
  PLOPLET_HOME   The directory for update credentials.
                 Default: ~/.ploplet/<server host>`;

const limits = { files: 100, bytes: 20 * 1024 * 1024, inline: 30720 };
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const slugPattern = /^[a-z]{3,6}(?:-[a-z]{3,6}){3}$/;
const media = /\.(png|jpe?g|gif|webp|avif|pdf|mp4|webm)$/i;
// Names that often hold keys, passwords or private data. Anyone with the
// link can read a published file, so the command asks for an option first.
const sensitive = (path) => {
  const name = path.split("/").pop().toLowerCase();
  return (
    /\.(pem|key|p12|pfx|jks|keystore|kdbx|ovpn|tfstate|sqlite3?|db|env)$/.test(
      name,
    ) ||
    /^id_(rsa|dsa|ecdsa|ed25519)$/.test(name) ||
    /secret|credential|password|passwd|private[-_.]?key/.test(name)
  );
};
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
    title,
    entry: chosen,
    asJson,
    includeSensitive,
  } = parse(args);
  const root = server();
  // Write tokens stay apart for each server.
  const dir =
    process.env.PLOPLET_HOME ||
    join(homedir(), ".ploplet", new URL(root).host.replace(/[^\w.-]/g, "_"));
  if (source === "list") return list(dir, root, asJson);
  if (source === "extend") return extend(dir, root, target, asJson);
  if (source === "delete") return destroy(dir, root, target, asJson);
  if (!source) throw usageError("Give a file or folder to publish.");
  const update = ref === undefined ? undefined : await resolve(dir, root, ref);
  // An update needs the write token of the first publish. An update
  // response repeats no token, so the saved token stays in the record.
  const previous = update === undefined ? {} : await saved(dir, update, root);
  const { found, size } = await collect(source);
  if (!found.length)
    throw Error(
      `There is no file to publish in ${source}. The command skips each name that starts with a dot, and it skips node_modules.`,
    );
  if (chosen !== undefined && !found.some((f) => f.path === chosen))
    throw Error(
      `There is no file ${chosen} in ${source}. --entry takes a path inside the folder, for example index.html or docs/report.md.`,
    );
  const entry = chosen ?? entryFile(found);
  const job = { root, dir, found, update, previous, title, entry: chosen };
  const files = prepare(found, size > limits.inline);
  const flagged = found.map((f) => f.path).filter(sensitive);
  const guard =
    flagged.length && !includeSensitive
      ? Error(
          `These files may hold keys or passwords: ${flagged.slice(0, 5).join(", ")}${flagged.length > 5 ? ` and ${flagged.length - 5} more` : ""}. Anyone who has the link can read every published file. Leave them out of ${source}, or run again with --include-sensitive if the user asked to share them. The command sent nothing.`,
        )
      : undefined;
  if (dryRun) return plan({ ...job, size, source, entry, flagged, guard });
  if (guard) throw guard;
  // The server refuses both, so stop before it makes a Plop.
  if (!entry) throw Error(noEntry);
  // A lost write token costs each later version. Make sure that this
  // machine can save it before the server makes a Plop.
  const made = await writable(dir);
  let data;
  try {
    data = await publish(job, files);
  } catch (e) {
    // A publish that fails leaves no new directory.
    if (made) await remove(dir);
    throw e;
  }
  const location = join(dir, `${data.id}.json`);
  const record = { ...previous, ...data, verified: false };
  let unsaved;
  // Save before the check. A failed check must not cost the credentials.
  try {
    await store(location, record);
  } catch (e) {
    unsaved = e;
  }
  const problem = await verify(data, found);
  // The saved result of the check is what `ploplet list` shows. The
  // credentials are safe at this point, so this save can fail with no loss.
  if (!problem && !unsaved)
    await store(location, { ...record, verified: true }).catch((e) =>
      console.error(
        `This machine cannot save the result of the check: ${detail(e)}. \`ploplet list\` shows this Plop as "check failed".`,
      ),
    );
  if (problem && !unsaved)
    throw Error(
      `The server reports version ${data.version} as ready, but the check failed: ${problem}. Update credentials are saved in ${location}. Publish a corrected version with: ${command(root)} ${source} --update ${data.url}`,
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
  const expires = formatExpiry(data.expires_at);
  const expiry = expires ? ` · Expires ${expires}` : "";
  const action = update ? "Updated" : "Published";
  console.error(
    `✓ ${action} and verified · ${count(found.length, "file")}${expiry}\n`,
  );
  // An update keeps the expiry, so a late update can have little time.
  const left = Date.parse(data.expires_at) - Date.now();
  if (update && left < 24 * 3600000)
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
  let slug = ref;
  const from = origin(ref);
  if (from) {
    if (from !== origin(root))
      throw Error(
        `The link ${ref} is on ${from}, but this command talks to ${root}. To use that link, set PLOPLET_URL to ${from}.`,
      );
    slug = new URL(ref).pathname.slice(1).replace(/\.(?:json|md)$/, "");
  }
  if (!slugPattern.test(slug)) throw usageError(badReference(ref));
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
    `This machine has no saved update credentials for ${slug}. Only the machine that published a Plop can change it. \`ploplet list\` shows what this machine can update.`,
  );
}

const badReference = (ref) =>
  `Give the link of the Plop, for example https://ploplet.xyz/rayuka-kinato-sunaki-oneko, its four names, or its id from \`ploplet list\`. This is none of them: ${ref}`;

/** Deletes a saved Plop on the server, then the saved record. */
async function destroy(dir, root, ref, asJson) {
  if (!ref) throw usageError("Give the link of the Plop to delete.");
  const id = await resolve(dir, root, ref);
  const previous = await saved(dir, id, root);
  const send = () =>
    fetch(`${root}/v1/delete`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, write_token: previous.write_token }),
    });
  const response = await send()
    .catch(send)
    .catch(() => undefined);
  const data = await answer(response);
  const name = previous.url ?? id;
  if (!response?.ok || data.status !== "deleted" || data.id !== id) {
    let text = `Delete of ${name} failed: ${reason(data, response?.status, root)}`;
    if (data.code === "not_found")
      text += ` The Plop may have expired, or an earlier delete may have finished. Open ${name} to check that it is gone. The saved file ${join(dir, `${id}.json`)} stays.`;
    throw Error(text);
  }
  // The token has no use now, so the record goes.
  await rm(join(dir, `${id}.json`), { force: true });
  console.error(`✓ Deleted · ${name} and all its versions no longer work\n`);
  if (asJson) json({ status: "deleted", id, url: data.url ?? previous.url });
}

/** Moves the expiry of a saved Plop to 72 hours from now. */
async function extend(dir, root, ref, asJson) {
  if (!ref) throw usageError("Give the link of the Plop to extend.");
  const id = await resolve(dir, root, ref);
  const previous = await saved(dir, id, root);
  const send = () =>
    fetch(`${root}/v1/extend`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, write_token: previous.write_token }),
    });
  // A repeat is safe. It sets the same expiry, or one a few seconds later.
  const response = await send()
    .catch(send)
    .catch(() => undefined);
  const data = await answer(response);
  const location = join(dir, `${id}.json`);
  const name = previous.url ?? id;
  if (data.code === "max_lifetime" && typeof data.expires_at === "string") {
    // The saved expiry follows the server, so `list` stays right.
    await store(location, { ...previous, expires_at: data.expires_at }).catch(
      () => {},
    );
    throw Error(
      `${name} already expires at ${formatExpiry(data.expires_at)}. That is the latest expiry: ${data.message ?? ""} To share the files after that, publish them again for a new link.`,
    );
  }
  if (
    !response?.ok ||
    data.status !== "ready" ||
    data.id !== id ||
    typeof data.expires_at !== "string"
  ) {
    let text = `Extend of ${name} failed: ${reason(data, response?.status, root)}`;
    if (data.code === "not_found")
      text += ` The Plop may have expired${typeof previous.expires_at === "string" ? ` (the saved expiry is ${previous.expires_at})` : ""}. An expired Plop cannot come back. Publish the files again for a new link.`;
    throw Error(text);
  }
  await store(location, { ...previous, expires_at: data.expires_at });
  const limit = formatExpiry(data.max_expires_at);
  console.error(
    `✓ Extended · Expires ${formatExpiry(data.expires_at)}${limit ? ` · Latest possible expiry ${limit}` : ""}\n`,
  );
  if (asJson) return json(summary(data));
  console.log(data.url ?? previous.url);
}

function formatExpiry(value) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  return new Date(time).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function parse(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--json") options.asJson = true;
    else if (arg === "--include-sensitive") options.includeSensitive = true;
    else if (arg === "--title" || arg.startsWith("--title=")) {
      if (options.title !== undefined)
        throw usageError("Give --title one time.");
      options.title = arg === "--title" ? args[++i] : arg.slice(8);
      if (!options.title?.trim()) throw usageError("--title needs a text.");
    } else if (arg === "--update" || arg.startsWith("--update=")) {
      if (options.update !== undefined)
        throw usageError("Give --update one time.");
      options.update = arg === "--update" ? args[++i] : arg.slice(9);
      if (!options.update) throw usageError("--update needs a link.");
    } else if (arg === "--entry" || arg.startsWith("--entry=")) {
      if (options.entry !== undefined)
        throw usageError("Give --entry one time.");
      options.entry = arg === "--entry" ? args[++i] : arg.slice(8);
      if (!options.entry) throw usageError("--entry needs a path.");
    } else if (arg.startsWith("-"))
      throw usageError(`Unknown argument: ${arg}`);
    else if (options.source === undefined) options.source = arg;
    else if (
      (options.source === "extend" || options.source === "delete") &&
      options.target === undefined
    )
      options.target = arg;
    // The first command line took the id as a second path.
    else if (options.update === undefined) options.update = arg;
    else throw usageError(`Unknown argument: ${arg}`);
  }
  if (
    (options.source === "extend" || options.source === "delete") &&
    options.update !== undefined
  )
    throw usageError(`${options.source} takes a link, not --update.`);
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
async function collect(source) {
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
    if (size > limits.bytes || found.length >= limits.files)
      throw Error("Limit is 100 files and 20 MiB.");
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
}) {
  const uploads = found.filter((f) => f.form === undefined).length;
  const how =
    uploads === found.length
      ? "by staged upload"
      : uploads
        ? `inline, with ${count(uploads, "file")} by staged upload`
        : "inline";
  console.log(`Dry run: nothing is sent to ${root}.`);
  if (update)
    console.log(
      `Add a version to ${update}. This machine saved version ${previous.version}.${typeof previous.expires_at === "string" ? ` The Plop expires at ${previous.expires_at}.` : ""}`,
    );
  console.log(`Publish ${count(found.length, "file")}, ${size} bytes, ${how}.`);
  console.log(`Entry file: ${entry ?? "none"}`);
  for (const file of found)
    console.log(
      `${String(file.size).padStart(10)}  ${file.path}${file.form === undefined ? "  (upload)" : ""}${flagged.includes(file.path) ? "  (sensitive)" : ""}`,
    );
  // The clock of this machine is the only source here, so say that.
  if (past(previous.expires_at))
    throw Error(
      `The saved expiry of this Plop is in the past on the clock of this machine, so the server refuses an update.${entry ? ` To publish the files as a new Plop, run: ${command(root)} ${source}` : ""}`,
    );
  if (update)
    console.log(
      `Command: ${command(root)} ${source} --update ${previous.url ?? update}`,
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
  if (
    typeof record?.write_token !== "string" ||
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
    write_token: job.previous.write_token,
    retry_key: randomUUID(),
  });
  // A repeat sends the same retry key, so the server commits one version.
  const send = () =>
    fetch(`${root}/v1/publish`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: payload,
    });
  let response = await send()
    .catch(send)
    .catch(() => undefined);
  let data = await answer(response);
  if (response?.status === 202 && data.status === "pending") {
    const uploads = Array.isArray(data.uploads) ? data.uploads : [];
    for (const item of uploads) {
      const file = found.find((f) => f.path === item?.path);
      if (!file || typeof item?.url !== "string")
        // The answer can hold an upload address, so print the path only.
        throw Error(
          `The server asked for an upload of a file that this command did not send: ${JSON.stringify(item?.path)}.`,
        );
      const put = () =>
        fetch(item.url, {
          method: "PUT",
          redirect: "error",
          body: file.bytes,
        });
      const sent = await put()
        .catch(put)
        .catch(() => undefined);
      // An upload address holds a ticket, so the message shows its server
      // part only.
      if (!sent?.ok)
        throw Error(
          `Upload of ${item.path} failed: ${reason(
            await answer(sent),
            sent?.status,
            origin(item.url) ?? "its upload address",
          )}`,
        );
    }
    response = await send()
      .catch(send)
      .catch(() => undefined);
    data = await answer(response);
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
    const text = `${data.message}${data.code ? ` [${data.code}]` : ""}${step}`;
    return /[.!?\]]$/.test(text) ? text : `${text}.`;
  }
  return status === undefined
    ? `the server did not answer at ${where}.`
    : `the server answered ${status} at ${where}.`;
}

/** Explains an answer that is not a committed version. */
function refusal(data, status, { root, dir, update, previous }) {
  let text = reason(data, status, root);
  if (update) {
    text = `Update of ${update} failed: ${text}`;
    const location = join(dir, `${update}.json`);
    if (data.code === "stale")
      // The saved version does not change by itself, so each new run fails
      // again until the saved file follows the server.
      text += ` The saved file ${location} has version ${previous.version}, but the server is at another version. Another client can have added a version, or an earlier update can have lost its answer. Read ${previous.url}.json for the version on the server. Set "version" in that file to that number, then run the command again.`;
    if (data.code === "not_found")
      text += ` The Plop may have expired${typeof previous.expires_at === "string" ? ` (the saved expiry is ${previous.expires_at})` : ""}, or the saved token is not valid for it. \`ploplet list\` shows the saved Plops and their expiry.`;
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
  const url =
    typeof data.verify_url === "string" && data.verify_url.startsWith(data.url)
      ? data.verify_url
      : `${data.url}.json`;
  const get = () =>
    fetch(url, {
      redirect: "error",
      headers: { Accept: "application/json" },
    });
  const response = await get()
    .catch(get)
    .catch(() => undefined);
  const meta = await answer(response);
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
async function list(dir, root, asJson) {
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
  for (const line of skipped) console.error(`Skipped ${line}`);
  rows.sort((a, b) => String(b.expires).localeCompare(String(a.expires)));
  if (asJson)
    return json(
      rows.map(({ id, version, expires, url, checked }) => ({
        id,
        url,
        version,
        expires_at: expires,
        expired: past(expires),
        verified: !checked,
      })),
    );
  for (const { id, version, expires, url, checked } of rows) {
    if (process.stdout.isTTY) {
      const when = formatExpiry(expires);
      const status = past(expires) ? "Expired" : "Expires";
      console.log(
        `\n${url}\nv${version}${when ? ` · ${status} ${when}` : ""}${checked}\nID  ${id}`,
      );
      continue;
    }
    console.log(
      `${id}  v${version}  ${expires ?? "no expiry"}${past(expires) ? " (expired)" : ""}  ${url}${checked}`,
    );
  }
}

main().catch((e) => {
  console.error(e.usage ? `${e.message}\n\n${usage}` : e.message);
  process.exitCode = 1;
});
