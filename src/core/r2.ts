import { mediaType } from "./media";
import { hash } from "./auth";
export type Asset = { path: string; digest: string; size: number };
export function validPath(path: string) {
  return (
    path.length <= 512 &&
    !/[\\?#%\p{Cc}\p{Cf}\p{Cs}]/u.test(path) &&
    path.split("/").every((p) => p && p !== "." && p !== "..")
  );
}
const digestPattern = /^[a-f0-9]{64}$/;

// Programs, installers, shortcuts, disk images and macro documents. Ploplet shares
// reports and pages, so it does not host files that run on the reader's
// computer.
const programs = new Set(
  (
    "exe msi msix msixbundle appx appxbundle msp com scr pif cpl dll sys " +
    "bat cmd ps1 psm1 vbs vbe jse wsf wsh hta lnk reg inf scf " +
    "jar apk aab xapk ipa dmg pkg mpkg deb rpm appimage run " +
    "iso img vhd vhdx crx xpi xll docm dotm xlsm xltm xlam pptm potm ppam " +
    "xlsb ppsm sldm iqy slk application appref-ms appinstaller gadget " +
    "command tool terminal workflow scpt scptd applescript desktop " +
    "url webloc website chm hlp msc mst jnlp pyz pyzw ws wsc sct " +
    "diagcab settingcontent-ms library-ms search-ms searchconnector-ms"
  ).split(" "),
);
/** Tells whether a path names a file type that Ploplet does not host. */
export function program(path: string) {
  // Windows drops dots and spaces at the end of a name when it saves a file.
  const name = path
    .split("/")
    .pop()!
    .toLowerCase()
    .replace(/[.\s]+$/, "");
  return name.includes(".") && programs.has(name.split(".").pop()!);
}

export type SnapshotError = {
  error: "too_many_files" | "duplicate_path" | "invalid_path" | "invalid_files";
};

/**
 * Reads a publish file map. Text is a string, small media is { base64 },
 * and a staged file is { sha256, size } whose bytes arrive by upload.
 */
export async function snapshot(files: Record<string, unknown>) {
  const entries = Object.entries(files).map(
    ([key, data]) => [key.normalize("NFC"), data] as const,
  );
  if (!entries.length) return { error: "invalid_files" } as SnapshotError;
  if (entries.length > 100) return { error: "too_many_files" } as SnapshotError;
  if (new Set(entries.map(([p]) => p)).size !== entries.length)
    return { error: "duplicate_path" } as SnapshotError;
  let total = 0;
  let inline = 0;
  const assets: Asset[] = [];
  const bodies = new Map<string, Uint8Array>();
  const staged: Asset[] = [];
  for (const [path, data] of entries.sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!validPath(path)) return { error: "invalid_path" } as SnapshotError;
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
        return { error: "invalid_files" } as SnapshotError;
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
        return { error: "invalid_files" } as SnapshotError;
      try {
        bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
      } catch {
        return { error: "invalid_files" } as SnapshotError;
      }
    } else if (typeof data === "string") bytes = new TextEncoder().encode(data);
    else return { error: "invalid_files" } as SnapshotError;
    total += bytes.length;
    inline += bytes.length;
    const digest = await hash(bytes);
    bodies.set(digest, bytes);
    assets.push({ path, digest, size: bytes.length });
  }
  return { assets, bodies, staged, total, inline };
}
