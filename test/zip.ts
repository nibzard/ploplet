// ABOUTME: Opens a ZIP archive for the tests with a reader of its own, so
// ABOUTME: that no code of the writer stands behind a passing check.
import { expect } from "vitest";

/** One file of an archive, as its record in the directory names it. */
export type File = {
  name: string;
  flags: number;
  mode: number;
  time: number;
  date: number;
  crc: number;
  bytes: Uint8Array;
};

/**
 * CRC-32 as the ZIP format defines it, one bit at a time. It shares no code
 * with the writer.
 */
export const crcOf = (bytes: Uint8Array) => {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
};

/**
 * Reads an archive the way a program that opens a ZIP file does: the
 * directory at the end names each entry, and its header stands at the start.
 * Each entry must come back with the check of its own bytes.
 */
export function opened(zip: Uint8Array): File[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  // A directory without a comment ends 22 bytes before the end.
  const end = zip.length - 22;
  expect(u32(end)).toBe(0x06054b50);
  expect(u16(end + 4)).toBe(0);
  expect(u16(end + 8)).toBe(u16(end + 10));
  let at = u32(end + 16);
  const files: File[] = [];
  for (let i = u16(end + 10); i > 0; i--) {
    expect(u32(at)).toBe(0x02014b50);
    const size = u32(at + 24);
    const crc = u32(at + 16);
    const start = u32(at + 42);
    const flags = u16(at + 8);
    // The header of an entry holds no check and no size. They follow its bytes.
    expect(u32(start)).toBe(0x04034b50);
    expect(u16(start + 6)).toBe(flags);
    const data = start + 30 + u16(start + 26) + u16(start + 28);
    expect(u32(data + size)).toBe(crc);
    expect(u32(data + size + 4)).toBe(size);
    const bytes = zip.slice(data, data + size);
    files.push({
      name: new TextDecoder("utf-8", { fatal: true }).decode(
        zip.subarray(at + 46, at + 46 + u16(at + 28)),
      ),
      flags,
      mode: u32(at + 38),
      time: u16(at + 12),
      date: u16(at + 14),
      crc,
      bytes,
    });
    expect(crc).toBe(crcOf(bytes));
    at += 46 + u16(at + 28) + u16(at + 30) + u16(at + 32);
  }
  expect(at).toBe(end);
  return files;
}
