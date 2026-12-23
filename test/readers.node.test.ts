// ABOUTME: Tests the CSV table that the hosted viewer and the viewer in the
// ABOUTME: browser share.
import { expect, test } from "vitest";
import { csvTable } from "../src/core/readers";
import { decodeText } from "../src/core/preview";

test("decodeText handles UTF-8, UTF-16 BOM, and Windows-1252 fallback", () => {
  // Windows-1252 "Hélène,Zürich" (0xe9 = é, 0xfc = ü)
  const win1252 = new Uint8Array([
    0x48, 0xe9, 0x6c, 0xe8, 0x6e, 0x65, 0x2c, 0x5a, 0xfc, 0x72, 0x69, 0x63,
    0x68,
  ]);
  expect(decodeText(win1252)).toBe("Hélène,Zürich");
  // UTF-16LE with BOM for "Hi"
  const utf16le = new Uint8Array([0xff, 0xfe, 0x48, 0x00, 0x69, 0x00]);
  expect(decodeText(utf16le)).toBe("Hi");
  // Valid UTF-8 stays UTF-8
  expect(decodeText(new TextEncoder().encode("Hélène,Zürich"))).toBe(
    "Hélène,Zürich",
  );
  // Truncated multi-byte UTF-8 still decodes as UTF-8, not Windows-1252.
  const full = new TextEncoder().encode("café");
  expect(decodeText(full.subarray(0, full.length - 1), true)).toBe("caf");
});

const cells = (html: string | null) =>
  [...(html ?? "").matchAll(/<(?:td|button)>([^<]*)</g)].map((m) => m[1]);

test("finds a comma, a semicolon or a tab as the separator", () => {
  for (const sign of [",", ";", "\t"])
    expect(cells(csvTable(`a${sign}b\n1${sign}2\n`))).toEqual([
      ..."ab12",
    ]);
  // A decimal comma does not split a cell of a semicolon file.
  expect(cells(csvTable("name;price\nA;1,50\n"))).toEqual([
    "name",
    "price",
    "A",
    "1,50",
  ]);
  expect(cells(csvTable('a,b\n"x;y;z",2\n'))).toEqual(["a", "b", "x;y;z", "2"]);
});

test("a table above the limit is no table, and the limit can move", () => {
  const big = "a,b\n" + "1,2\n".repeat(3000);
  expect(csvTable(big)).toBeNull();
  expect(csvTable(big, 100000)).toContain("<table");
});

test("a cell cannot add markup", () => {
  const html = csvTable("<script>x</script>,b\n<img src=x>,2\n")!;
  expect(html.match(/<script>/g)).toHaveLength(1);
  expect(html).not.toContain("<img");
});

test("short CSV rows are padded with empty cells instead of falling back to text", () => {
  const html = csvTable("a,b,c\n1,2\n4,5,6\n")!;
  expect(html).toContain("<table");
  expect(cells(html)).toEqual(["a", "b", "c", "1", "2", "", "4", "5", "6"]);
});
