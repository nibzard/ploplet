// ABOUTME: Writes a ZIP archive as a stream. Each entry keeps its bytes as
// ABOUTME: they are, so that a reader needs no program to open them.

/** One file of an archive. `open` gives its bytes, or a stream of them. */
export type Entry = {
  name: string;
  /** The time of the last change of the file, in milliseconds. */
  time: number;
  open: () => Promise<Uint8Array | ReadableStream<Uint8Array>>;
};

// An archive without ZIP64 holds fewer than these bytes in all. The bytes
// include the header of each entry and the directory at the end.
export const zipBytes = 0xfff00000;

const encoder = new TextEncoder();
const block = (size: number) => {
  const bytes = new Uint8Array(size);
  return { bytes, at: new DataView(bytes.buffer) };
};

/** The time fields of an entry, in UTC. An entry from before 1980 reads as 1980. */
function stamp(ms: number) {
  const d = new Date(Math.max(ms, 315532800000));
  return [
    (d.getUTCHours() << 11) |
      (d.getUTCMinutes() << 5) |
      (d.getUTCSeconds() >> 1),
    ((d.getUTCFullYear() - 1980) << 9) |
      ((d.getUTCMonth() + 1) << 5) |
      d.getUTCDate(),
  ];
}

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
/** The running check of one entry. `add` takes bytes. `end` gives the CRC-32. */
function check() {
  let crc = 0xffffffff;
  return {
    add(bytes: Uint8Array) {
      for (let i = 0; i < bytes.length; i++)
        crc = table[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    },
    end: () => (crc ^ 0xffffffff) >>> 0,
  };
}

/** The header at the start of an entry. Bit 3 of the flags says that its check and size come after its bytes. */
function lead(name: Uint8Array, flags: number, time: number, date: number) {
  const { bytes, at } = block(30 + name.length);
  at.setUint32(0, 0x04034b50, true);
  at.setUint16(4, 20, true);
  at.setUint16(6, flags, true);
  at.setUint16(10, time, true);
  at.setUint16(12, date, true);
  at.setUint16(26, name.length, true);
  bytes.set(name, 30);
  return bytes;
}

type Kept = {
  name: Uint8Array;
  flags: number;
  time: number;
  date: number;
  crc: number;
  size: number;
  offset: number;
};

/** One record of the directory at the end of an archive. */
function kept(e: Kept) {
  const { bytes, at } = block(46 + e.name.length);
  at.setUint32(0, 0x02014b50, true);
  // Unix made the entry. Everyone can read the file, and no one can run it.
  at.setUint16(4, (3 << 8) | 20, true);
  at.setUint16(6, 20, true);
  at.setUint16(8, e.flags, true);
  at.setUint16(12, e.time, true);
  at.setUint16(14, e.date, true);
  at.setUint32(16, e.crc, true);
  at.setUint32(20, e.size, true);
  at.setUint32(24, e.size, true);
  at.setUint16(28, e.name.length, true);
  at.setUint32(38, 0x81a40000, true);
  at.setUint32(42, e.offset, true);
  bytes.set(e.name, 46);
  return bytes;
}

/** The end of the directory: where the directory is, and how many entries it holds. */
function ending(count: number, size: number, offset: number) {
  const { bytes, at } = block(22);
  at.setUint32(0, 0x06054b50, true);
  at.setUint16(8, count, true);
  at.setUint16(10, count, true);
  at.setUint32(12, size, true);
  at.setUint32(16, offset, true);
  return bytes;
}

/** The bytes of an entry, one chunk at a time. */
async function* chunks(data: Uint8Array | ReadableStream<Uint8Array>) {
  if (data instanceof ReadableStream) yield* data;
  else yield data;
}

/**
 * The body of a ZIP archive with these entries. The archive sends the
 * bytes of one entry at a time, so a large entry needs no memory. An
 * entry that does not open ends the archive with an error. `end` hears
 * `true` when the archive gave all its bytes, and `false` when an entry
 * failed or the reader stopped.
 */
export function archive(entries: Entry[], end?: (whole: boolean) => void) {
  const directory: Kept[] = [];
  let offset = 0;
  async function* parts() {
    try {
      for (const entry of entries) {
        const name = encoder.encode(entry.name);
        // Bit 11 says that the name is UTF-8.
        const flags = 8 | (/^[\x00-\x7f]*$/.test(entry.name) ? 0 : 0x800);
        const [time, date] = stamp(entry.time);
        const crc = check();
        const start = offset;
        yield lead(name, flags, time, date);
        offset += 30 + name.length;
        let size = 0;
        for await (const chunk of chunks(await entry.open())) {
          crc.add(chunk);
          size += chunk.length;
          yield chunk;
        }
        offset += size;
        const sum = crc.end();
        const { bytes, at } = block(12);
        at.setUint32(0, sum, true);
        at.setUint32(4, size, true);
        at.setUint32(8, size, true);
        yield bytes;
        offset += 12;
        directory.push({
          name,
          flags,
          time,
          date,
          crc: sum,
          size,
          offset: start,
        });
      }
      const start = offset;
      for (const e of directory) {
        yield kept(e);
        offset += 46 + e.name.length;
      }
      yield ending(directory.length, offset - start, start);
    } catch (err) {
      end?.(false);
      throw err;
    }
  }
  const next = parts();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await next.next();
      if (done) {
        end?.(true);
        controller.close();
      } else controller.enqueue(value);
    },
    // A reader that stops ends the entry that is open.
    async cancel() {
      end?.(false);
      await next.return(undefined);
    },
  });
}
