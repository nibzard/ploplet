#!/usr/bin/env node
// ABOUTME: Prints the active Plops of the hosted service: `npm run list`.
// ABOUTME: It reads D1 with your Wrangler login. The newest Plop is first.
import { pathToFileURL } from "node:url";
import { styleText } from "node:util";
import { database } from "./stats.mjs";

const hour = 3600000;

const timeLeft = (expires, now) => {
  // `npm run keep` sets this expiry.
  if (expires >= Date.UTC(2100, 0, 1)) return "kept";
  const hours = Math.floor((expires - now) / hour);
  if (hours < 1) return "under 1 h left";
  return hours > 72 ? `${Math.floor(hours / 24)} days left` : `${hours} h left`;
};

const count = (n, noun) =>
  `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;

const size = (bytes) =>
  bytes < 1e6
    ? `${Math.max(1, Math.round(bytes / 1000))} kB`
    : `${(bytes / 1e6).toFixed(1)} MB`;

// Migration 0004 computed the creation time from the expiry. A Plop that was
// already kept has a time in 2099, so its real date is not known.
const made = (created, now) =>
  created > now ? [] : [`made ${new Date(created).toISOString().slice(5, 10)}`];

/**
 * Formats rows of { title, slug, version, views, files, bytes, created,
 * expires }. The files and bytes are those of the current version.
 */
export function listing(rows, now) {
  return [
    `${count(rows.length, "active Plop")}, UTC days`,
    ...rows.flatMap((row) => [
      "",
      // A stranger writes the title. Control characters can change a terminal.
      styleText("bold", row.title.replace(/[\p{Cc}\p{Cf}]/gu, " ")),
      `ploplet.xyz/${row.slug}`,
      `${count(row.views, "view")} · ${timeLeft(row.expires, now)}`,
      [
        `v${row.version}`,
        count(row.files, "file"),
        size(row.bytes),
        ...made(row.created, now),
      ].join(" · "),
    ]),
  ].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const now = Date.now();
  const rows = database(
    `SELECT title, COALESCE(slug, 'p/' || id) AS slug, version, views,
       json_array_length(manifest) AS files,
       (SELECT SUM(json_extract(value, '$.size')) FROM json_each(manifest)) AS bytes,
       created, expires
     FROM plops JOIN plop_versions v USING(id)
     WHERE expires>${now}
       AND version=(SELECT MAX(version) FROM plop_versions WHERE id=v.id)
     ORDER BY created>${now}, created DESC`,
  );
  console.log(listing(rows, now));
}
