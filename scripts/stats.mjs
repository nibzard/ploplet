#!/usr/bin/env node
// ABOUTME: Prints the usage metrics of the hosted service: `npm run stats`.
// ABOUTME: It reads Analytics Engine and D1 with your Wrangler login.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const day = 86400000;
/** The events that `track` and `count` in src/metrics.ts write. */
export const usageEvents = [
  ...["create", "update", "extend", "delete", "view"],
  ...["open", "prompt", "plan", "pricing"],
];
const iso = (time) => new Date(time).toISOString().slice(0, 10);

/**
 * Computes the metrics from rows of { day, event, publisher, plop, channel,
 * n }. Every period ends today, in UTC. An active publisher made, updated,
 * extended or deleted a Plop.
 */
export function summarize(rows, now) {
  // Days from the event to today. Today is 0.
  const age = (row) => (Date.parse(iso(now)) - Date.parse(row.day)) / day;
  const within = (from, to) =>
    rows.filter((row) => age(row) >= from && age(row) < to);
  const publishers = (list) =>
    new Set(list.map((row) => row.publisher).filter(Boolean));
  const total = (list, ...events) =>
    list
      .filter((row) => events.includes(row.event))
      .reduce((sum, row) => sum + Number(row.n), 0);
  const period = (from, to) => {
    const list = within(from, to);
    return {
      publishers: publishers(list).size,
      creates: total(list, "create"),
      updates: total(list, "update"),
      views: total(list, "view"),
    };
  };
  const month = within(0, 30);
  const created = new Set(
    month.filter((row) => row.event === "create").map((row) => row.plop),
  );
  const viewed = new Set(
    rows.filter((row) => row.event === "view").map((row) => row.plop),
  );
  const channels = {};
  for (const row of month)
    if (row.event === "create" || row.event === "update")
      channels[row.channel] = (channels[row.channel] ?? 0) + Number(row.n);
  const retention = [];
  for (let week = 4; week >= 1; week--) {
    const before = publishers(within(week * 7, week * 7 + 7));
    const after = publishers(within(week * 7 - 7, week * 7));
    retention.push({
      from: iso(now - (week * 7 + 6) * day),
      publishers: before.size,
      returned: [...before].filter((key) => after.has(key)).length,
    });
  }
  // A page event has the address of the page in the channel column.
  const pages = {};
  for (const row of month)
    if (row.event === "open" || row.event === "prompt") {
      pages[row.channel] ??= { open: 0, prompt: 0 };
      pages[row.channel][row.event] += Number(row.n);
    }
  return {
    pages,
    periods: [1, 7, 30].map((days) => ({
      days,
      current: period(0, days),
      previous: period(days, days * 2),
    })),
    opened: {
      created: created.size,
      viewed: [...created].filter((plop) => viewed.has(plop)).length,
    },
    retention,
    channels,
    daily: Array.from({ length: 14 }, (_, i) => ({
      day: iso(now - (13 - i) * day),
      ...period(13 - i, 14 - i),
    })),
  };
}

const share = (part, whole) =>
  whole ? `${Math.round((part / whole) * 100)}%` : "–";

/**
 * Computes the paid plan report. `marks` are rows of { day, event, outcome,
 * code, plan, account, channel, n } from Ploplet. `ledger` are rows of
 * { day, event, outcome, code, n, ms } from the account Worker, where `ms`
 * is the median duration. Each period is 7 days, with the 7 days before it.
 */
export function paid(marks, ledger, now) {
  const age = (row) => (Date.parse(iso(now)) - Date.parse(row.day)) / day;
  const counted = (rows, test) =>
    [0, 7].map((from) => {
      const list = rows.filter(
        (row) => age(row) >= from && age(row) < from + 7 && test(row),
      );
      return {
        n: list.reduce((sum, row) => sum + Number(row.n), 0),
        accounts: new Set(list.map((row) => row.account).filter(Boolean)).size,
      };
    });
  const is =
    (event, outcome = "ok", codes) =>
    (row) =>
      row.event === event &&
      row.outcome === outcome &&
      (!codes || codes.includes(row.code));
  const total = (rows, test) => counted(rows, test).map(({ n }) => n);
  // The first keep of an account is its first in the three months of data.
  const first = new Map();
  for (const row of marks.filter(is("keep")))
    if (row.account && !(first.get(row.account) <= row.day))
      first.set(row.account, row.day);
  const started = [...first.values()].map((date) => ({ day: date, n: 1 }));
  const refused = {};
  for (const row of marks)
    if (row.event === "refused" && age(row) < 7)
      refused[row.code] = (refused[row.code] ?? 0) + Number(row.n);
  const waits = ledger.filter(
    (row) =>
      is("plan", "active")(row) && row.code === "pending" && age(row) < 7,
  );
  const failed = (event, codes) => total(marks, is(event, "no", codes));
  return {
    funnel: {
      "Pricing visits from a Plop": total(marks, is("pricing")),
      "Plans selected": total(marks, is("plan")),
      "Reservations asked": total(marks, is("waitlist", "ok", ["asked"])),
      "Reservations confirmed": total(
        marks,
        is("waitlist", "ok", ["confirmed"]),
      ),
      "Sign-ins": total(ledger, is("signin_confirm")),
      "Claim links": total(marks, is("claim")),
      "Checkouts started": total(marks, is("checkout")),
      "Plans paid": total(
        ledger,
        (row) => is("plan", "active")(row) && row.code !== "unknown",
      ),
      "Plans renewed": total(ledger, is("plan", "renewed")),
      "Plans canceled": total(ledger, is("plan", "canceled")),
      "First keeps": total(started, () => true),
      "Plops kept": total(marks, is("keep")),
      Exports: total(marks, is("export")),
      Unlocks: total(marks, is("unlock")),
    },
    // Accounts that used the dashboard, a keep, an export or a key.
    accounts: counted(marks, (row) => row.account).map((one) => one.accounts),
    delay: waits.length
      ? Math.max(...waits.map((row) => Number(row.ms)))
      : null,
    refused: Object.entries(refused).sort((a, b) => b[1] - a[1]),
    // Each of these needs a look when it is not 0.
    alerts: {
      "Keep failed after payment": failed("keep", ["save_failed"]),
      "Cleanup failed": failed("cleanup"),
      "Export failed": failed("export"),
      "Checkout failed": failed("checkout"),
      "Dashboard failed": failed("dashboard"),
      "Webhook failed": total(
        ledger,
        (row) =>
          is("webhook", "failed")(row) || is("webhook", "bad_signature")(row),
      ),
      "Reconciliation failed": total(ledger, is("reconcile", "failed")),
      "Mail failed": total(
        ledger,
        (row) => is("mail", "failed")(row) || is("signin_send", "failed")(row),
      ),
    },
  };
}

/**
 * The text of the paid plan report. `speed` has a row for each channel and
 * size range of the publishes. `stored` has a row for each kind of Plop.
 * `state` counts the Plops whose payment or data needs a look.
 */
export function paidReport({ stats, speed, stored, state }) {
  const line = (...cells) =>
    "  " +
    cells
      .map((cell, i) => (i ? String(cell).padStart(12) : cell.padEnd(28)))
      .join("");
  const mib = (bytes) => (Number(bytes) / 1048576).toFixed(1);
  const pairs = (list) =>
    Object.entries(list).map(([name, [n, before]]) => line(name, n, before));
  return [
    line("Paid plan", "7 days", "7 before"),
    ...pairs(stats.funnel),
    line("Active accounts", ...stats.accounts),
    ...(stats.delay === null
      ? []
      : [
          `  Longest median wait for a payment on one day: ${Math.round(stats.delay / 1000)} s`,
        ]),
    "",
    line("Needs a look", "7 days", "7 before"),
    ...pairs(stats.alerts),
    ...Object.entries(state).map(([name, n]) => line(name, n ?? 0, "")),
    "",
    line("Refused calls, 7 days", "Calls"),
    ...stats.refused.slice(0, 15).map(([code, n]) => line(code, n)),
    "",
    line("Publishes, 7 days", "Count", "p95 in ms"),
    ...speed.map((row) =>
      line(
        `${row.channel}, up to ${row.size}`,
        Number(row.n),
        Math.round(row.p95),
      ),
    ),
    "",
    line("Storage", "Plops", "MiB", "MiB in 7 days", "Accounts"),
    ...stored.map((row) =>
      line(row.kind, row.plops, mib(row.bytes), mib(row.recent), row.accounts),
    ),
  ].join("\n");
}

export function report(stats, waitlist) {
  const line = (...cells) =>
    "  " +
    cells
      .map((cell, i) => (i ? String(cell).padStart(12) : cell.padEnd(20)))
      .join("");
  const names = { 1: "Today (DAU)", 7: "7 days (WAU)", 30: "30 days (MAU)" };
  const [today, , month] = stats.periods;
  return [
    "Ploplet metrics · UTC days · (previous period)",
    "",
    line("Active", "Publishers", "New Plops", "Updates", "Views"),
    ...stats.periods.map(({ days, current, previous }) =>
      line(
        names[days],
        ...["publishers", "creates", "updates", "views"].map(
          (key) => `${current[key]} (${previous[key]})`,
        ),
      ),
    ),
    line(
      "DAU / MAU",
      share(today.current.publishers, month.current.publishers),
    ),
    "",
    `Opened in a browser: ${stats.opened.viewed} of ${stats.opened.created} new Plops in 30 days (${share(stats.opened.viewed, stats.opened.created)}). The publisher can be the reader.`,
    "",
    line("Retention", "Publishers", "Next week", "Rate"),
    ...stats.retention.map((week) =>
      line(
        `Week of ${week.from}`,
        week.publishers,
        week.returned,
        share(week.returned, week.publishers),
      ),
    ),
    "",
    line("Channel, 30 days", "Publishes"),
    ...Object.entries(stats.channels).map(([name, n]) => line(name, n)),
    "",
    line("Page, 30 days", "Files opened", "Prompts"),
    ...Object.entries(stats.pages).map(([page, n]) =>
      line(page, n.open, n.prompt),
    ),
    "",
    line("Waitlist", "Total", "Last 7 days"),
    ...waitlist.map((row) => line(row.plan, row.total, row.recent)),
    "",
    line("Day", "Publishers", "New Plops", "Updates", "Views"),
    ...stats.daily.map((row) =>
      line(row.day, row.publishers, row.creates, row.updates, row.views),
    ),
  ].join("\n");
}

const wrangler = (...args) =>
  execFileSync("npx", ["wrangler", ...args], {
    encoding: "utf8",
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
    // An error message includes this output. A warning stays quiet.
    stdio: ["ignore", "pipe", "pipe"],
  });

/** Reads the events of Ploplet and of the account Worker. */
async function events() {
  const { token } = JSON.parse(wrangler("auth", "token", "--json"));
  const headers = { Authorization: `Bearer ${token}` };
  const api = "https://api.cloudflare.com/client/v4/accounts";
  let account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!account) {
    const { result } = await (await fetch(api, { headers })).json();
    if (result?.length !== 1)
      throw new Error("Set CLOUDFLARE_ACCOUNT_ID to select one account.");
    account = result[0].id;
  }
  const query = async (sql) => {
    const response = await fetch(`${api}/${account}/analytics_engine/sql`, {
      method: "POST",
      headers,
      body: sql,
    });
    const text = await response.text();
    if (!response.ok)
      throw new Error(`Analytics Engine: ${response.status} ${text}`);
    return JSON.parse(text).data;
  };
  // Cloudflare makes the table when the Worker writes the first event.
  const tables = await query("SHOW TABLES");
  const read = (dataset, sql) =>
    tables.some((table) => table.dataset === dataset) ? query(sql) : [];
  const date = "formatDateTime(timestamp, '%Y-%m-%d') AS day";
  const since = (days) => `timestamp > NOW() - INTERVAL '${days}' DAY`;
  // The dataset holds two shapes of rows. The name of the event tells which
  // one: `usage` rows come from `track` and `count`, the others from `mark`.
  const usage = `blob1 IN ('${usageEvents.join("', '")}')`;
  const [rows, marks, speed, ledger] = await Promise.all([
    read(
      "ploplet_events",
      `SELECT ${date}, blob1 AS event,
        blob2 AS publisher, blob3 AS plop, blob4 AS channel,
        SUM(_sample_interval) AS n
       FROM ploplet_events WHERE ${since(90)} AND ${usage}
       GROUP BY day, event, publisher, plop, channel`,
    ),
    read(
      "ploplet_events",
      `SELECT ${date}, blob1 AS event, blob2 AS outcome, blob3 AS code,
        blob4 AS plan, blob5 AS account, blob7 AS channel,
        SUM(_sample_interval) AS n
       FROM ploplet_events WHERE ${since(90)} AND NOT (${usage})
       GROUP BY day, event, outcome, code, plan, account, channel`,
    ),
    read(
      "ploplet_events",
      `SELECT blob4 AS channel, blob6 AS size, SUM(_sample_interval) AS n,
        quantileExactWeighted(0.95)(double1, _sample_interval) AS p95
       FROM ploplet_events
       WHERE ${since(7)} AND blob1 IN ('create', 'update') AND blob6 != ''
       GROUP BY channel, size ORDER BY channel, size`,
    ),
    read(
      "letware_account_events",
      `SELECT ${date}, blob1 AS event, blob2 AS outcome, blob3 AS code,
        SUM(_sample_interval) AS n,
        quantileExactWeighted(0.5)(double1, _sample_interval) AS ms
       FROM letware_account_events
       WHERE ${since(14)} AND blob5 IN ('', 'ploplet')
       GROUP BY day, event, outcome, code`,
    ),
  ]);
  return { rows, marks, speed, ledger };
}

/** One row for each reservation, each kind of Plop and each count to check. */
export const questions = (now) => ({
  waitlist: `SELECT plan, COUNT(*) AS total, SUM(created>${now - 7 * day}) AS recent FROM waitlist GROUP BY plan ORDER BY total DESC`,
  // Versions of one Plop share a stored file, so each digest counts once.
  stored: `WITH live AS (
      SELECT id, owner, CASE WHEN permanent=1 THEN 'Permanent' WHEN owner IS NULL THEN 'Anonymous' ELSE 'Free account' END AS kind
      FROM plops WHERE permanent=1 OR expires>${now}),
    files AS (
      SELECT v.id, json_extract(f.value,'$.digest') AS digest, MAX(json_extract(f.value,'$.size')) AS size, MIN(v.committed) AS at
      FROM plop_versions v JOIN live USING(id), json_each(v.manifest) f GROUP BY 1, 2)
    SELECT kind, COUNT(DISTINCT live.id) AS plops, COUNT(DISTINCT owner) AS accounts,
      COALESCE(SUM(size),0) AS bytes, COALESCE(SUM(CASE WHEN at>${now - 7 * day} THEN size END),0) AS recent
    FROM live LEFT JOIN files USING(id) GROUP BY kind ORDER BY bytes DESC`,
  state: `SELECT
      (SELECT COUNT(*) FROM plops WHERE hold<${now - 27 * 3600000}) AS "Payments open for 27 hours",
      (SELECT COUNT(*) FROM plops WHERE permanent=0 AND expires<=${now - 3600000} AND (claim_until IS NULL OR claim_until<=${now - 3600000})) AS "Expired Plops not deleted",
      (SELECT COUNT(*) FROM plops WHERE permanent=1 AND id NOT IN (SELECT id FROM plop_versions)) AS "Permanent Plops, no files",
      (SELECT COALESCE(CAST(MAX(n)/1048576 AS INTEGER),0) FROM (SELECT SUM(size) AS n FROM (
        SELECT p.owner, MAX(json_extract(f.value,'$.size')) AS size FROM plops p JOIN plop_versions v USING(id), json_each(v.manifest) f
        WHERE p.owner IS NOT NULL GROUP BY p.id, json_extract(f.value,'$.digest')) GROUP BY owner)) AS "Largest account in MiB"`,
});

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const now = Date.now();
  const ask = questions(now);
  const [waitlist, stored, state] = JSON.parse(
    wrangler(
      ...["d1", "execute", "DB", "--env", "production", "--remote", "--json"],
      "--command",
      [ask.waitlist, ask.stored, ask.state].join(";\n"),
    ),
  ).map(({ results }) => results);
  const { rows, marks, speed, ledger } = await events();
  if (!rows.length) console.log("No events yet.\n");
  console.log(report(summarize(rows, now), waitlist));
  // The price list events are `usage` rows, which name their page only.
  const plans = rows
    .filter(({ event }) => event === "plan" || event === "pricing")
    .map((row) => ({ ...row, outcome: "ok", code: row.channel }));
  const stats = paid([...marks, ...plans], ledger, now);
  console.log("\n" + paidReport({ stats, speed, stored, state: state[0] }));
}
