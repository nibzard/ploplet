import { expect, test } from "vitest";
import { md } from "../src/core/preview";

test("renders common Markdown blocks", () => {
  const html = md(
    "# Title\n\nSome **bold** and *em* and `x<y`.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> quote\n\n```\n<b>\n```\n\n---",
  );
  expect(html).toContain("<h1>Title</h1>");
  expect(html).toContain("<strong>bold</strong> and <em>em</em>");
  expect(html).toContain("<code>x&lt;y</code>");
  expect(html).toContain("<ul><li>one</li><li>two</li></ul>");
  expect(html).toContain("<th>a</th>");
  expect(html).toContain("<blockquote><p>quote</p></blockquote>");
  expect(html).toContain("<pre><code>&lt;b&gt;</code></pre>");
  expect(html).toContain("<hr>");
});

test("never emits input as markup or attributes", () => {
  const html = md(
    '<script>alert(1)</script>\n\n[x](javascript:alert(1)) ![a](" onerror=alert(1))\n\n| <img src=x> |\n|---|',
  );
  expect(html).not.toMatch(/<(script|img|a)\b/);
  expect(html).not.toMatch(/<[a-z\d]+\s(?!class="(url|table)">)/);
  expect(html).not.toContain("href");
});

test("keeps code inside link labels", () => {
  expect(md("[`a.ts`](../a.ts) [b](https://x.test)")).toBe(
    '<p><u><code>a.ts</code></u> <u>b</u> <span class="url">https://x.test</span></p>',
  );
});

test("terminates on indented and odd lines", () => {
  expect(md("  # not a heading\n|\n>")).toContain("<p># not a heading");
});

import { csvTable, jsonTree } from "../src/core/readers";
test("data readers escape untrusted cells and preserve quoted CSV", () => {
  const table = csvTable('title,notes\r\n"One, two","top\n""<img>"""');
  expect(table).toContain("<td>One, two</td>");
  expect(table).toContain("top\n&quot;&lt;img&gt;&quot;");
  expect(csvTable('one,two\n"unclosed')).toBeNull();
  const tree = jsonTree('{"<script>":["hello"]}');
  expect(tree).toContain("&lt;script&gt;");
  expect(tree).toContain("<details open>");
  expect(jsonTree("bad")).toBeNull();
});
