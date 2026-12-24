// ABOUTME: Checks the ZIP archive of an export with a reader of its own, so
// ABOUTME: that each file comes back with its name, its bytes and its check.
import { archive, type Entry } from "../src/core/zip";
import { expect, test } from "vitest";
import { crcOf, opened } from "./zip";

const encoder = new TextEncoder();
const sha256 = async (bytes: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));

/** A stream that gives `bytes` in blocks of `block` bytes. */
const blocked = (bytes: Uint8Array, block: number) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += block)
        controller.enqueue(bytes.subarray(at, at + block));
      controller.close();
    },
  });
const text = (s: string) => encoder.encode(s);

test("the check agrees with the known answer", () => {
  expect(crcOf(text("123456789"))).toBe(0xcbf43926);
});

test("each file comes back with its name, its bytes and its check", async () => {
  const time = Date.UTC(2026, 11, 24, 10, 31, 52);
  // 1.5 MiB from a number sequence, so that every byte value occurs.
  const noise = Uint8Array.from(
    { length: 1572864 },
    (_, i) => ((i * 2654435761) >>> 8) & 255,
  );
  const names = [
    "manifest.json",
    "v/1/index.html",
    "v/1/notes/été.md",
    "v/1/empty.txt",
    "v/1/film.webm",
    "v/1/old.txt",
  ];
  const entries: Entry[] = [
    {
      name: names[0],
      time,
      open: async () => text('{"format":"ploplet-export/1"}\n'),
    },
    { name: names[1], time, open: async () => blocked(text("<p>Hi</p>"), 3) },
    { name: names[2], time, open: async () => text("# Été") },
    { name: names[3], time, open: async () => new Uint8Array() },
    { name: names[4], time, open: async () => blocked(noise, 65536) },
    // A time from before 1980 reads as the first minute of 1980.
    { name: names[5], time: 0, open: async () => text("old") },
  ];
  const zip = new Uint8Array(
    await new Response(archive(entries)).arrayBuffer(),
  );
  const files = opened(zip);
  expect(files.map((f) => f.name)).toEqual(names);
  for (const f of files) expect(f.crc).toBe(crcOf(f.bytes));
  expect(files.map((f) => f.crc).slice(0, 4)).toEqual([
    crcOf(text('{"format":"ploplet-export/1"}\n')),
    crcOf(text("<p>Hi</p>")),
    crcOf(text("# Été")),
    0,
  ]);
  expect(await sha256(files[4].bytes)).toEqual(await sha256(noise));
  expect(files[5].bytes).toEqual(text("old"));
  // Bit 3 says that the check and the size follow the bytes. Bit 11 says
  // that the name is UTF-8.
  expect(files.map((f) => f.flags)).toEqual([8, 8, 0x808, 8, 8, 8]);
  // Everyone reads the file, and no one runs it.
  expect(files.every((f) => f.mode === 0x81a40000)).toBe(true);
  expect(files.slice(0, 5).map((f) => [f.time, f.date])).toEqual(
    Array.from({ length: 5 }, () => [
      (10 << 11) | (31 << 5) | 26,
      (46 << 9) | (12 << 5) | 24,
    ]),
  );
  expect([files[5].time, files[5].date]).toEqual([0, (1 << 5) | 1]);
});

test("the archive opens a file only when the reader asks for its bytes", async () => {
  const openedNames: string[] = [];
  const entry = (name: string): Entry => ({
    name,
    time: 0,
    open: async () => {
      openedNames.push(name);
      return text(name);
    },
  });
  const reader = archive(["a", "b", "c"].map(entry)).getReader();
  // A file has three blocks: its header, its bytes and its check. The
  // reader may also ask for one block more than it gave out.
  for (let i = 0; i < 3; i++) await reader.read();
  expect(openedNames).toEqual(["a"]);
  await reader.cancel();
  for (let i = 0; i < 20; i++) await reader.read().catch(() => null);
  expect(openedNames).toEqual(["a"]);
});

test("a reader that stops cancels the file that it reads", async () => {
  let cancelled = false;
  const reader = archive([
    {
      name: "film.webm",
      time: 0,
      open: async () =>
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(new Uint8Array(65536));
          },
          cancel() {
            cancelled = true;
          },
        }),
    },
  ]).getReader();
  for (let i = 0; i < 5; i++) await reader.read();
  expect(cancelled).toBe(false);
  await reader.cancel();
  expect(cancelled).toBe(true);
});

test("a file that does not open ends the archive with its error", async () => {
  const stream = archive([
    { name: "manifest.json", time: 0, open: async () => text("{}") },
    {
      name: "v/1/gone.html",
      time: 0,
      open: async () => {
        throw new Error("export_file_missing");
      },
    },
  ]);
  await expect(new Response(stream).arrayBuffer()).rejects.toThrow(
    "export_file_missing",
  );
});

test("the archive tells how it ended, one time", async () => {
  const entry = (open: Entry["open"]): Entry => ({
    name: "a.txt",
    time: 0,
    open,
  });
  const all = async (
    entries: Entry[],
    read: (s: ReadableStream<Uint8Array>) => Promise<unknown>,
  ) => {
    const heard: boolean[] = [];
    await read(archive(entries, (whole) => heard.push(whole)));
    for (let i = 0; i < 5; i++) await Promise.resolve();
    return heard;
  };
  const bytes = (s: ReadableStream<Uint8Array>) =>
    new Response(s).arrayBuffer();
  // The reader had every byte.
  expect(await all([entry(async () => text("a"))], bytes)).toEqual([true]);
  // The reader stopped.
  expect(
    await all([entry(async () => text("a"))], (s) => s.getReader().cancel()),
  ).toEqual([false]);
  // A file did not open.
  expect(
    await all(
      [
        entry(async () => {
          throw new Error("export_file_missing");
        }),
      ],
      async (s) => bytes(s).catch(() => null),
    ),
  ).toEqual([false]);
});
