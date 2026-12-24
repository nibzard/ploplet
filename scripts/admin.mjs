#!/usr/bin/env node
// Change the expiry of a Plop in production:
//
//   npm run takedown -- <link-or-id>   Hide the Plop now.
//   npm run keep -- <link-or-id>       Keep the Plop until 2100-01-01.
//
// Takedown sets `expires` to 0. That hides every version at once, because
// all reads filter on expiry and responses use `Cache-Control: no-store`.
// The owner cannot update it again. The cleanup cron deletes the rows and
// the R2 bytes. Keep is for the home page examples. Durable Object alarms
// reject dates after 2189, so keep uses 2100-01-01. A Plop that does not
// expire loses that state only through a takedown.
import { execFileSync } from "node:child_process";

const [mode, input] = process.argv.slice(2);
const expires = { takedown: 0, keep: Date.UTC(2100, 0, 1) }[mode];
// A takedown ends a Plop that has no expiry. Keep leaves such a Plop
// unchanged.
const set = `expires=${expires}${mode === "takedown" ? ", permanent=0" : ""}`;
const live =
  mode === "keep"
    ? `permanent=0 AND expires>${Date.now()}`
    : "(permanent=1 OR expires>0)";
if (expires === undefined || !input) {
  console.error("Usage: npm run takedown|keep -- <link-or-id> [--local]");
  process.exit(1);
}
const key = input
  .replace(/[?#].*$/, "")
  .replace(/\/+$/, "")
  .split("/")
  .pop();
const slug = /^[a-z]{3,6}(?:-[a-z]{3,6}){3}(?:\.(?:md|json))?$/.test(key);
const id =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.(?:md|json))?$/.test(
    key,
  );
if (!slug && !id) {
  console.error(`Not a Ploplet link or id: ${input}`);
  process.exit(1);
}
// The patterns above allow no quotes, so the value is safe in SQL.
const value = key.replace(/\.(md|json)$/, "");
const where = slug ? `slug='${value}'` : `id='${value}'`;
const target = process.argv.includes("--local")
  ? ["--local"]
  : ["--env", "production", "--remote"];
let out;
try {
  out = execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      "DB",
      ...target,
      "--json",
      "--command",
      `UPDATE plops SET ${set} WHERE ${where} AND ${live} RETURNING id`,
    ],
    { encoding: "utf8", env: { ...process.env, WRANGLER_HIDE_BANNER: "true" } },
  );
} catch (err) {
  console.error(String(err?.stderr || err?.message || err).trim());
  process.exit(1);
}
const rows = JSON.parse(out)[0]?.results ?? [];
if (!rows.length) {
  console.error(`No Plop matched ${value}. It may have expired already.`);
  process.exit(2);
}
console.log(
  mode === "keep"
    ? `Kept ${rows[0].id} until 2100-01-01.`
    : `Took down ${rows[0].id}. The cleanup cron deletes its files.`,
);
