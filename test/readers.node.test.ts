// ABOUTME: Tests the CSV table that the hosted viewer and the viewer in the
// ABOUTME: browser share.
import { expect, test } from "vitest";
import { csvTable } from "../src/core/readers";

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
