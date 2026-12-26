// ABOUTME: Tests the text that `npm run list` prints for the active Plops.
// ABOUTME: The rows have the shape of the D1 answer.
import { stripVTControlCharacters } from "node:util";
import { expect, test } from "vitest";
// @ts-expect-error The command line has no type declarations.
import { listing } from "../scripts/list.mjs";

const now = Date.parse("2027-03-31T15:00:00Z");
const hour = 3600000;
const row = (title: string, left: number, version = 1) => ({
  title,
  slug: "abcdef-abcdef-abcdef-abcdef",
  version,
  views: 25,
  files: 6,
  bytes: 1234567,
  created: now - 24 * hour,
  expires: now + left * hour,
});
const print = (rows: ReturnType<typeof row>[]): string =>
  stripVTControlCharacters(listing(rows, now));

test("lists the title, link, views, time left and files of each Plop", () => {
  expect(print([row("Q1 report", 47.5, 3)])).toBe(
    [
      "1 active Plop, UTC days",
      "",
      "Q1 report",
      "ploplet.xyz/abcdef-abcdef-abcdef-abcdef",
      "25 views · 47 h left",
      "v3 · 6 files · 1.2 MB · made 03-30",
    ].join("\n"),
  );
});

test("shows long times in days, and marks a kept Plop", () => {
  const kept = { ...row("Example", 1), expires: Date.UTC(2100, 0, 1) };
  const text = print([row("Long", 24 * 6), row("Soon", 0.5), kept]);
  expect(text).toContain("3 active Plops");
  expect(text).toContain("6 days left");
  expect(text).toContain("under 1 h left");
  expect(text).toContain("25 views · kept");
});

test("leaves out a creation date in the future", () => {
  const kept = {
    ...row("Example", 1, 2),
    created: Date.UTC(2099, 11, 29),
    expires: Date.UTC(2100, 0, 1),
  };
  expect(print([kept]).split("\n").at(-1)).toBe("v2 · 6 files · 1.2 MB");
});

test("uses the singular for one, and a small unit for a small Plop", () => {
  const small = { ...row("Note", 5), views: 1, files: 1, bytes: 12 };
  const text = print([small]);
  expect(text).toContain("1 view · 5 h left");
  expect(text).toContain("v1 · 1 file · 1 kB · made");
});

test("a title cannot send control characters to the terminal", () => {
  const text: string = listing([row("a\u001b]0;x\u0007b\nc\u202ed", 5)], now);
  expect(text).toContain("a ]0;x b c d");
});

test("reports no active Plops", () => {
  expect(print([])).toBe("0 active Plops, UTC days");
});
