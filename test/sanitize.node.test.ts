// ABOUTME: Tests which file names a publish accepts and how it cleans a
// ABOUTME: title, so that the storage gives the same text back.
import { expect, test } from "vitest";
import { title } from "../src/core/ax";
import { validPath } from "../src/core/r2";

const fallback = "a.md";
// Each line: an input and the title that it gives.
const cases: [string, string][] = [
  ["", fallback],
  ["  ", fallback],
  ["Résumé — Q&A", "Résumé — Q&A"],
  // One half of a character becomes one replacement character.
  ["x\ud800y", "x\ufffdy"],
  ["a\udbffb", "a\ufffdb"],
  ["a\udc00b", "a\ufffdb"],
  // XML refuses these two, and the link card draws the title as XML. Each
  // one becomes a space, as a control character does.
  ["a\ufffeb", "a b"],
  ["a\uffffb", "a b"],
  ["a\uffffb".repeat(41).slice(0, 121), "a b".repeat(40)],
  ["a\ufdd0b", "a\ufdd0b"],
  // The cut at 120 characters does not divide a character.
  ["a" + "😀".repeat(60), "a" + "😀".repeat(59)],
  ["b".repeat(121), "b".repeat(120)],
  // A control character is a space, and the title does not end with one.
  ["a".repeat(119) + "\u0001b", "a".repeat(119)],
  // A format character is a space.
  ["Line\u202etwo", "Line two"],
];

test("a title is complete text that XML accepts and that stays the same", () => {
  for (const [input, want] of cases) {
    const name = title(input, fallback);
    expect(name, JSON.stringify(input)).toBe(want);
    // D1 stores UTF-8, which changes a broken half of a character.
    expect(name.isWellFormed(), JSON.stringify(input)).toBe(true);
    // The same title through the function again does not change.
    expect(title(name, fallback), JSON.stringify(input)).toBe(name);
  }
});

test("the fallback title gets the same cleaning", () => {
  // The Worker passes the entry file name as the fallback.
  for (const [fallback, want] of [
    ["\uffff.txt", ".txt"],
    ["\udfff2", "\ufffd2"],
    ["a\ufffeb", "a b"],
    // A file name of only such characters gives no title. The viewer page
    // then shows its own name.
    ["\ufffe", ""],
  ] as const) {
    expect(title("", fallback)).toBe(want);
    expect(title("\u0001", fallback)).toBe(want);
  }
});

test("a file name holds complete Unicode text", () => {
  for (const name of [
    "a\ud800b.txt",
    "\udfff",
    "a\udc00/\udbff.md",
    "x\ud83dy.txt",
  ])
    expect(validPath(name), JSON.stringify(name)).toBe(false);
  for (const name of ["é.txt", "😀.md", "report—final.pdf", "a&b.txt"])
    expect(validPath(name), JSON.stringify(name)).toBe(true);
});
