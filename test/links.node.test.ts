import { expect, test } from "vitest";
import { newName, newSlug, syllables } from "../src/core/links";

test("a new link is four names of three syllables", () => {
  for (let i = 0; i < 1000; i++)
    expect(newSlug()).toMatch(/^[a-z]{3,6}(?:-[a-z]{3,6}){3}$/);
});

test("the syllables give 343,000 distinct names", () => {
  // Each syllable ends in a vowel and has at most one consonant, so no two
  // syllable sequences spell the same name. The entropy figure in
  // src/core/links.ts depends on this.
  expect(syllables).toHaveLength(70);
  expect(new Set(syllables).size).toBe(70);
  for (const s of syllables) expect(s).toMatch(/^[kstnhmyrwgzdbp]?[aiueo]$/);
});

test("names cover the syllables and skip blocked words", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 20000; i++) {
    const name = newName();
    expect(name).not.toMatch(/kike|kuso|nazi|niga|nige|pedo|rape/);
    seen.add(name.match(/^[kstnhmyrwgzdbp]?[aiueo]/)![0]);
  }
  // 20,000 draws reach every first syllable.
  expect(seen.size).toBe(70);
});

test("links do not repeat", () => {
  const links = new Set(Array.from({ length: 10000 }, newSlug));
  expect(links.size).toBe(10000);
});
