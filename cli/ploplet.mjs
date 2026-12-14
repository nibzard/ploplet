#!/usr/bin/env node
import {
  mkdir,
  lstat,
  readFile,
  readdir,
  writeFile,
  rename,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { createHash } from "node:crypto";
import { homedir } from "node:os";

async function main() {
  const [source, id] = process.argv.slice(2);
  if (!source || (id && !/^[a-f0-9-]{36}$/.test(id)))
    throw Error("Usage: ploplet <file-or-folder> [existing-id]");
  const root = "http://127.0.0.1:8787";
  const dir = process.env.PLOPLET_HOME || join(homedir(), ".ploplet", "local");
  const found = [];
  let size = 0;
  async function visit(file, path) {
    const info = await lstat(file);
    if (info.isDirectory()) {
      for (const name of await readdir(file)) {
        if (name.startsWith(".") || name === "node_modules") continue;
        await visit(join(file, name), path ? path + "/" + name : name);
      }
      return;
    }
    if (!info.isFile()) throw Error("Only regular files are supported.");
    size += info.size;
    if (size > 20 * 1024 * 1024 || found.length >= 100)
      throw Error("Limit is 100 files and 20 MiB.");
    found.push({ path: path || basename(file), bytes: await readFile(file) });
  }
  await visit(source, "");
  // Small bundles go inline. Larger ones are staged: the server lists the
  // files it still needs, the CLI uploads them, then commits once.
  const staged = size > 30720;
  const files = Object.create(null);
  for (const { path, bytes } of found)
    files[path] = staged
      ? {
          sha256: createHash("sha256").update(bytes).digest("hex"),
          size: bytes.length,
        }
      : /\.(png|jpe?g|gif|webp|avif|pdf|mp4|webm)$/i.test(path)
        ? { base64: bytes.toString("base64") }
        : new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(
            bytes,
          );
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const previous = id
    ? JSON.parse(await readFile(join(dir, id + ".json"), "utf8"))
    : {};
  const payload = JSON.stringify({
    files,
    id,
    expected_version: previous.version,
    write_token: previous.write_token,
    retry_key: crypto.randomUUID(),
  });
  const send = () =>
    fetch(root + "/v1/publish", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: payload,
    });
  let response = await send().catch(send);
  let data = await response.json();
  if (response.status === 202 && data.status === "pending") {
    for (const item of data.uploads) {
      const { bytes } = found.find((f) => f.path === item.path);
      const put = await fetch(item.url, { method: "PUT", body: bytes });
      if (!put.ok)
        throw Error((await put.json()).message || "Upload did not complete.");
      console.error("Uploaded " + item.path);
    }
    response = await send().catch(send);
    data = await response.json();
  }
  if (
    !response.ok ||
    data.status !== "ready" ||
    !data.url ||
    !/^[-a-f0-9]{36}$/.test(data.id)
  )
    throw Error(data.message || "Publish did not complete.");
  const location = join(dir, data.id + ".json");
  const temp = location + "." + crypto.randomUUID();
  await writeFile(temp, JSON.stringify({ ...previous, ...data }), {
    mode: 0o600,
    flag: "wx",
  });
  await rename(temp, location);
  console.error("Private update credentials saved in " + location);
  console.log(data.url);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
