// ABOUTME: Tests the metrics that `npm run stats` computes from event rows.
// ABOUTME: The rows have the shape of the Analytics Engine answer.
import { stripVTControlCharacters } from "node:util";
import { expect, test } from "vitest";
// @ts-expect-error The command line has no type declarations.
import { report, summarize } from "../scripts/stats.mjs";

const now = Date.parse("2027-03-31T15:00:00Z");
const row = (
  day: string,
  event: string,
  publisher: string,
  plop: string,
  channel = "cli",
  n: number | string = 1,
) => ({ day, event, publisher, plop, channel, n });
const rows = [
  row("2027-03-31", "create", "ann", "p1"),
  row("2027-03-31", "update", "ann", "p1", "mcp", "2"),
  row("2027-03-31", "view", "", "p1", "", 5),
  row("2027-03-30", "create", "bob", "p2", "http"),
  // Ann was active in the week before, so she returned. Cat did not.
  row("2027-03-24", "create", "ann", "p3"),
  row("2027-03-20", "extend", "cat", "p4"),
  row("2027-02-20", "create", "dan", "p5"),
];

test("counts each publisher once in a period, and compares periods", () => {
  const [today, week, month] = summarize(rows, now).periods;
  expect(today.current).toEqual({
    publishers: 1,
    creates: 1,
    updates: 2,
    views: 5,
  });
  expect(today.previous.publishers).toBe(1);
  expect(week.current.publishers).toBe(2);
  expect(week.previous.publishers).toBe(2);
  expect(month.current.publishers).toBe(3);
  expect(month.previous.publishers).toBe(1);
});

test("computes opened Plops, retention and channels", () => {
  const stats = summarize(rows, now);
  expect(stats.opened).toEqual({ created: 3, viewed: 1 });
  expect(stats.retention.at(-1)).toEqual({
    from: "2027-03-18",
    publishers: 2,
    returned: 1,
  });
  expect(stats.channels).toEqual({ cli: 2, mcp: 2, http: 1 });
  expect(stats.daily).toHaveLength(14);
  expect(stats.daily.at(-1)).toMatchObject({ day: "2027-03-31", creates: 1 });
});

test("reports without events", () => {
  const text = report(summarize([], now), [
    { plan: "pro_annual", total: 3, recent: 1 },
  ]);
  expect(text).toContain("DAU / MAU");
  expect(text).toContain("pro_annual");
  expect(text).not.toMatch(/NaN|undefined|Infinity/);
});

test("adds up opened files and copied prompts for each page", () => {
  const stats = summarize(
    [
      ...rows,
      row("2027-03-30", "open", "", "", "/csv-viewer", 4),
      row("2027-03-31", "open", "", "", "/csv-viewer", "3"),
      row("2027-03-31", "prompt", "", "", "/csv-viewer", 1),
    ],
    now,
  );
  expect(stats.pages).toEqual({ "/csv-viewer": { open: 7, prompt: 1 } });
  // A page event is not a publish.
  expect(stats.channels).toEqual({ cli: 2, mcp: 2, http: 1 });
  expect(report(stats, [])).toMatch(/\/csv-viewer +7 +1/);
});

test("fits the report on a phone screen", () => {
  const busy = [
    ...rows,
    row("2027-03-31", "view", "", "p1", "", 900),
    row("2027-03-29", "view", "", "p1", "", 900),
    row("2027-03-31", "open", "", "", "/markdown-viewer", 120),
  ];
  const text: string = report(summarize(busy, now), [
    { plan: "pro_annual", total: 120, recent: 30 },
  ]);
  const lines = stripVTControlCharacters(text).split("\n");
  expect(lines.filter((line) => line.length > 44)).toEqual([]);
});
