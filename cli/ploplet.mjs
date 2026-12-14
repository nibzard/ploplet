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
import { homedir } from "node:os";

async function main() {
  const [source, id] = process.argv.slice(2);
  if (!source || (id && !/^[a-f0-9-]{36}$/.test(id)))
    throw Error("Usage: ploplet <file-or-folder> [existing-id]");
  const root = "http://127.0.0.1:8787";
  const dir = process.env.PLOPLET_HOME || join(homedir(), ".ploplet", "local");
  const files = Object.create(null);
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
    if (size > 30720 || Object.keys(files).length >= 100)
      throw Error("Limit is 100 files and 30,720 bytes.");
    const bytes = await readFile(file);
    files[path || basename(file)] = /\.(png|jpe?g|gif|webp|avif|pdf)$/i.test(
      file,
    )
      ? { base64: bytes.toString("base64") }
      : new TextDecoder("utf8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(bytes);
  }
  await visit(source, "");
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
  const response = await send().catch(send);
  const data = await response.json();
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
