// ABOUTME: Tests how a Markdown document splits into sections for search.
import { expect, test } from "vitest";
import { sections } from "../src/core/search";

const url = "https://example.com/x";

test("a heading at the end of a document is a complete title", () => {
  const [, last] = sections(url, "# Name\n\nintro\n## Setup");
  expect(last).toEqual({ title: "Name: Setup", url, text: "" });
});

test("the front matter is not a section and the first heading names the rest", () => {
  const all = sections(
    url,
    "---\ntitle: t\n---\n# Name\n\nintro\n\n## One\n\ntext\n## Two\n",
  );
  expect(all.map((section) => section.title)).toEqual([
    "Name",
    "Name: One",
    "Name: Two",
  ]);
  expect(all.map((section) => section.text)).toEqual(["intro", "text", ""]);
});
