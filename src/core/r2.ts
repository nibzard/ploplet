import { mediaType } from "./media";
import { hash } from "./auth";
export type Asset = { path: string; digest: string; size: number };
export function validPath(path: string) {
  return (
    path.length <= 512 &&
    !/[\\?#%\p{Cc}]/u.test(path) &&
    path.split("/").every((p) => p && p !== "." && p !== "..")
  );
}
const digestPattern = /^[a-f0-9]{64}$/;

/**
 * Reads a publish file map. Text is a string, small media is { base64 },
 * and a staged file is { sha256, size } whose bytes arrive by upload.
 */
export async function snapshot(files: Record<string, unknown>) {
  const entries = Object.entries(files).map(
    ([key, data]) => [key.normalize("NFC"), data] as const,
  );
  if (
    !entries.length ||
    entries.length > 100 ||
    new Set(entries.map(([p]) => p)).size !== entries.length
  )
    return;
  let total = 0;
  let inline = 0;
  const assets: Asset[] = [];
  const bodies = new Map<string, Uint8Array>();
  const staged: Asset[] = [];
  for (const [path, data] of entries.sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!validPath(path)) return;
    if (
      data &&
      typeof data === "object" &&
      "sha256" in data &&
      "size" in data
    ) {
      const { sha256, size } = data;
      if (
        typeof sha256 !== "string" ||
        !digestPattern.test(sha256) ||
        !Number.isSafeInteger(size) ||
        (size as number) < 0
      )
        return;
      const asset = { path, digest: sha256, size: size as number };
      total += asset.size;
      staged.push(asset);
      assets.push(asset);
      continue;
    }
    let bytes: Uint8Array;
    if (mediaType(path)) {
      if (
        !data ||
        typeof data !== "object" ||
        !("base64" in data) ||
        typeof data.base64 !== "string"
      )
        return;
      try {
        bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
      } catch {
        return;
      }
    } else if (typeof data === "string") bytes = new TextEncoder().encode(data);
    else return;
    total += bytes.length;
    inline += bytes.length;
    const digest = await hash(bytes);
    bodies.set(digest, bytes);
    assets.push({ path, digest, size: bytes.length });
  }
  return { assets, bodies, staged, total, inline };
}
