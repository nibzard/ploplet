#!/usr/bin/env node
// ABOUTME: Prints the usage metrics of the hosted service: `npm run stats`.
// ABOUTME: It reads Analytics Engine and D1 with your Wrangler login.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const day = 86400000;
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
  if (!tables.some((table) => table.dataset === "ploplet_events")) return [];
  return query(
    `SELECT formatDateTime(timestamp, '%Y-%m-%d') AS day, blob1 AS event,
      blob2 AS publisher, blob3 AS plop, blob4 AS channel,
      SUM(_sample_interval) AS n
     FROM ploplet_events WHERE timestamp > NOW() - INTERVAL '90' DAY
     GROUP BY day, event, publisher, plop, channel`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [{ results }] = JSON.parse(
    wrangler(
      ...["d1", "execute", "DB", "--env", "production", "--remote", "--json"],
      "--command",
      `SELECT plan, COUNT(*) AS total, SUM(created>${Date.now() - 7 * day}) AS recent FROM waitlist GROUP BY plan ORDER BY total DESC`,
    ),
  );
  const rows = await events();
  if (!rows.length) console.log("No events yet.\n");
  console.log(report(summarize(rows, Date.now()), results));
}
