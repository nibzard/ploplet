// ABOUTME: Tests the metrics that `npm run stats` computes from event rows.
// ABOUTME: The rows have the shape of the Analytics Engine answer.
import { readdirSync, readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { expect, test } from "vitest";
// @ts-expect-error The command line has no type declarations.
import * as stats from "../scripts/stats.mjs";

const { paid, paidReport, questions, report, summarize, usageEvents } = stats;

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

const mark = (
  day: string,
  event: string,
  outcome = "ok",
  code = "",
  account = "",
  n: number | string = 1,
) => ({ day, event, outcome, code, plan: "", account, channel: "web", n });

test("reports the paid plan by week, with first keeps and failures", () => {
  const stats = paid(
    [
      mark("2027-03-31", "keep", "ok", "paid", "ann"),
      mark("2027-03-30", "keep", "ok", "pro", "bob"),
      // Bob kept a Plop before, so this week has one first keep only.
      mark("2027-03-22", "keep", "ok", "pro", "bob"),
      mark("2027-03-31", "keep", "no", "save_failed", "cat"),
      mark("2027-03-31", "refused", "no", "publish.limited", "", "4"),
      mark("2027-03-01", "refused", "no", "publish.limited", "", "9"),
      mark("2027-03-29", "cleanup", "no", "orphans"),
      mark("2027-03-29", "waitlist", "ok", "asked", "", 3),
      mark("2027-03-29", "waitlist", "ok", "confirmed", "", 2),
      mark("2027-03-29", "waitlist", "ok", "confirmed", "", 1),
    ],
    [
      { ...mark("2027-03-31", "plan", "active", "pending"), ms: 9000 },
      { ...mark("2027-03-31", "plan", "active", "unknown"), ms: 1 },
      { ...mark("2027-03-31", "plan", "canceled", "active"), ms: 1 },
      { ...mark("2027-03-31", "webhook", "bad_signature"), ms: 1 },
    ],
    now,
  );
  expect(stats.funnel).toMatchObject({
    "Reservations asked": [3, 0],
    "Reservations confirmed": [3, 0],
    "Plans paid": [1, 0],
    "Plans canceled": [1, 0],
    "First keeps": [1, 1],
    "Plops kept": [2, 1],
  });
  expect(stats.accounts).toEqual([3, 1]);
  expect(stats.delay).toBe(9000);
  expect(stats.refused).toEqual([["publish.limited", 4]]);
  expect(stats.alerts).toMatchObject({
    "Keep failed after payment": [1, 0],
    "Cleanup failed": [1, 0],
    "Webhook failed": [1, 0],
    "Mail failed": [0, 0],
  });
  const text = paidReport({
    stats,
    speed: [{ channel: "cli", size: "30 KiB", n: "3", p95: 41.6 }],
    stored: [
      { kind: "Permanent", plops: 1, accounts: 1, bytes: 2097152, recent: 0 },
    ],
    state: { "Expired Plops not deleted": 2 },
  });
  expect(text).toMatch(/cli, up to 30 KiB +3 +42/);
  expect(text).toMatch(/Permanent +1 +2\.0 +0\.0 +1/);
  expect(text).toMatch(/Expired Plops not deleted +2/);
  expect(text).not.toMatch(/NaN|undefined|Infinity/);
});

test("reports a paid plan without events", () => {
  const text = paidReport({
    stats: paid([], [], now),
    speed: [],
    stored: [],
    state: {},
  });
  expect(text).not.toMatch(/NaN|undefined|Infinity|null/);
});

test("the two shapes of rows share no event name", () => {
  const source = ["routes", "index", "metrics"]
    .map((name) => `src/${name}.ts`)
    .concat(readdirSync("src/handlers").map((name) => `src/handlers/${name}`))
    .map((name) => readFileSync(name, "utf8"));
  const marked = source.flatMap((text) =>
    [...text.matchAll(/event: "(\w+)"/g)].map(([, name]) => name),
  );
  expect(marked).toEqual(
    expect.arrayContaining(["keep", "refused", "cleanup", "waitlist"]),
  );
  expect(marked.filter((name) => usageEvents.includes(name))).toEqual([]);
  const types = source[2].match(/type (?:Page)?Event =[^;]+;/g)!.join("");
  expect(usageEvents.toSorted()).toEqual(
    [...types.matchAll(/"(\w+)"/g)].map(([, name]) => name).toSorted(),
  );
});

test("counts stored bytes once for each file of a Plop", () => {
  const db = new Database(":memory:");
  for (const name of readdirSync("migrations").toSorted())
    db.exec(readFileSync("migrations/" + name, "utf8"));
  const plop = db.prepare(
    "INSERT INTO plops(id,write_hash,expires,slug,owner,permanent,hold) VALUES(?,'h',?,?,?,?,?)",
  );
  const version = db.prepare(
    "INSERT INTO plop_versions(id,version,title,entry,manifest,retry_hash,committed) VALUES(?,?,'t','a',?,?,?)",
  );
  const files = (...list: [string, number][]) =>
    JSON.stringify(list.map(([digest, size]) => ({ path: "a", digest, size })));
  const week = 7 * 86400000;
  plop.run("kept", 0, "a", "ann", 1, null);
  version.run("kept", 1, files(["x", 1048576]), "r1", now - 2 * week);
  // The second version keeps one file and adds one.
  version.run(
    "kept",
    2,
    files(["x", 1048576], ["y", 2097152]),
    "r2",
    now - 1000,
  );
  plop.run("loose", now + 1000, "b", null, 0, null);
  version.run("loose", 1, files(["x", 10]), "r3", now - 1000);
  plop.run("old", now - week, "c", null, 0, null);
  plop.run("held", now + 1000, "d", "bob", 0, now - week);
  plop.run("empty", 0, "e", "ann", 1, null);
  const ask = questions(now);
  expect(db.prepare(ask.stored).all()).toEqual([
    {
      kind: "Permanent",
      plops: 2,
      accounts: 1,
      bytes: 3145728,
      recent: 2097152,
    },
    { kind: "Anonymous", plops: 1, accounts: 0, bytes: 10, recent: 10 },
    { kind: "Free account", plops: 1, accounts: 1, bytes: 0, recent: 0 },
  ]);
  expect(db.prepare(ask.state).get()).toEqual({
    "Payments open for 27 hours": 1,
    "Expired Plops not deleted": 1,
    "Permanent Plops, no files": 1,
    "Largest account in MiB": 3,
  });
  db.close();
});
