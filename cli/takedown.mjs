#!/usr/bin/env node
// Take down a Plop in production: `npm run takedown -- <link-or-id>`.
// Setting `expires` to 0 hides every version at once, because all reads
// filter on expiry and responses use `Cache-Control: no-store`. The owner
// cannot update it again. The hourly cron deletes the rows and R2 bytes.
import { execFileSync } from "node:child_process";

const input = process.argv[2];
if (!input) {
  console.error("Usage: npm run takedown -- <viewer-link-or-id> [--local]");
  process.exit(1);
}
const key = input
  .replace(/[?#].*$/, "")
  .replace(/\/+$/, "")
  .split("/")
  .pop();
const slug = /^[a-z]{3,6}(?:-[a-z]{3,6}){3}(?:\.(?:md|json))?$/.test(key);
const id = /^[a-f0-9-]{36}(?:\.(?:md|json))?$/.test(key);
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
const out = execFileSync(
  "npx",
  [
    "wrangler",
    "d1",
    "execute",
    "DB",
    ...target,
    "--json",
    "--command",
    `UPDATE plops SET expires=0 WHERE ${where} AND expires>0 RETURNING id`,
  ],
  { encoding: "utf8", env: { ...process.env, WRANGLER_HIDE_BANNER: "true" } },
);
const rows = JSON.parse(out)[0]?.results ?? [];
if (!rows.length) {
  console.error(`No Plop matched ${value}. It may have expired already.`);
  process.exit(2);
}
console.log(`Took down ${rows[0].id}. The hourly cron deletes its files.`);
