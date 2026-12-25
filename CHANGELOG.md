# Changelog

This file lists the notable changes to the `ploplet` command line and the hosted service. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Schema for ownership and retention (`migrations/0008_ownership.sql`): `plops.owner`, `permanent`, `updated`, `lock`, `grants`, `claim`, `claim_until` and `hold`. Existing Plops stay anonymous. Apply the migration before the deploy of this release.
- A Plop that does not expire (`permanent`) stays readable in every view, accepts updates and live connections, and the cleanup job keeps it. The viewer, `.json`, `.md` and `ploplet_status` return no expiry.
- Accounts. Sign in by email through the Letware account Worker. Paid checkout stays closed until its Polar products exist. Anonymous publishing needs no account, as before.
- Pro limits: 100 MiB for each version and 50 versions. `/v1/limits` names them under `pro`.
- `POST /v1/claim` moves an anonymous Plop to an account with a private link that works one time. A Plop that waits for its payment stays live.
- A confirmed payment makes each live Plop of the account permanent: at the next look at the dashboard, or in the cleanup job before the Plop expires. Cleanup deletes an expired Plop of an account only when its plan is Free, or after seven days without an answer about the plan.
- A dashboard at `/dashboard`: each Plop of the account, its versions, password, update keys, export and delete, and the plan.
- `POST /v1/export` and the dashboard give a zip archive with every version. An export needs no plan.
- A password for a permanent Plop. It covers the viewer, the files, `.json`, `.md`, the link card and the live connection. An unlock lasts 12 hours.
- Update keys, which update one Plop from any machine.
- CLI: `login`, `logout`, `keep <link>` and `download <link>`. `--json` adds `retention` and `limits`, and `list --json` adds `permanent`.
- Publish, extend and `ploplet_status` return `retention`, `limits` and `next_action`, and `max_expires_at` for a temporary Plop.
- The skill, `/http.md`, `/auth.md` and the OpenAPI file cover claims, exports, update keys and passwords.
- `npm run stats` reports the paid plan, failures, publish times and storage. The privacy page and the terms name what Ploplet records and the rules of Pro.
- `npm run takedown` also removes the state that has no expiry. `npm run keep` leaves such a Plop unchanged.

### Changed

- The price list sells Pro on the dashboard. Only Single Keep stays on the waitlist.
- `plop_versions` no longer caps the version number in its schema. The Worker checks the limit.
- The worker tests apply every migration through `test/migrate.ts`.
- A step of the cleanup job that fails does not stop the next step.
- `npm run deploy` needs the secret `ACCOUNT_TOKEN` and a deployed account Worker.

### Fixed

- A publish that repeats the retry key of an expired Plop with an open claim answers `409 retry_conflict`. Before, it deleted files that the claim still needed.

## [0.0.9] - 2026-12-24

### Changed

- The CLI keeps 12 uploads open at one time, not 5.
- A publish makes fewer D1 and R2 calls. A new Plop with inline files makes 3 D1 calls, not 7. An update checks only the files that the current version lacks.
- An update does not wait for the message to open viewers. A failed message no longer fails a committed update.
- `/v1/count` accepts 60 events an hour from each network.

### Fixed

- The CLI gives uploads 1 more second for each 100 KB of the publish. Before, an upload that took longer than 30 seconds failed.
- A publish that reuses the retry key of an expired Plop keeps its files. Before, the server deleted the expired Plop after it stored the new files, and both had the same storage prefix.
- A `HEAD` request with a body answers like a `HEAD` request. Before, it caused a `500`.
- A JSON-RPC request with an `id` that is not a text, a number or `null` gets `-32600 Invalid request`. Before, an `id` with 5000 or more levels of nesting caused a `500`.
- A publish with a file name that has half of a character gives `400 invalid_path`. Before, the publish answered `200`, and the view page answered `500`.
- A title with the character `U+FFFE` or `U+FFFF` no longer causes a `500` on the image of the link card. Titles are complete text in NFC.
- A malformed `CF-Connecting-IP` header no longer causes a `500`.
- A file with the extension `constructor` or `__proto__` gets the media type `text/plain`. Before, the `Content-Type` header held the text of an internal function or `[object Object]`.
- The CLI accepts a file with a name such as `constructor` or `toString`. Before, it read the name as an option and found no file.
- The CLI prints no `[object Object]` when an error answer has a code or a message that is not a text.
- The document search keeps the last character of a heading that ends a document.
- `/v1/count` always sends a text page name to the metrics.

## [0.0.8] - 2026-12-23

### Added

- Legal pages at `/terms` (including `#abuse`) and `/privacy`, linked from the footer, sitemap, `robots.txt` and pricing footnote.
- Parallel staged uploads (pool of 5) in the CLI and parallel R2 `head`/`put` calls on the server.
- `migrations/0007_rate_buckets_index.sql` indexing `rate_buckets(expires)` for cron cleanup.
- `HEAD` support across routes, `Allow` headers on `405`, `Retry-After` on `429`, `416` on unsatisfiable video `Range` requests, and `Disallow: /` on `preview.ploplet.xyz/robots.txt`.
- Shared UTF-16/UTF-8/Windows-1252 text decoding (`decodeText`) for browser drop viewers and `.md`/`.json` views.

### Changed

- Sensitive-file guard in the CLI now checks every path segment and catches `.env.*`, `apikey`, `key`/`keys`, `token`, and `secrets/` folders.
- CLI requests now enforce a 30-second timeout (`AbortSignal.timeout`), suggest `--retry-key` on no-answer errors, tighten argument parsing (`--title --json`, `-file.md`, `list --update`), and exit 0 with a warning if local credential updates fail after server-side `extend`/`delete` succeeds.
- API/MCP updates preserve custom titles when omitted, no-op identical republishes instead of burning versions, include `current_version` + recovery `next_action` on `409 stale`, and split publish `400` codes (`too_many_files`, `invalid_path`, `duplicate_path`, `invalid_files`).
- Markdown `.md` views place the untrusted publisher title below the `"Untrusted content"` marker, and `GET /mcp` returns `405 Allow: POST`.
- Viewer live updates skip reloading the iframe when the displayed file's digest is unchanged, announce version reloads, restore focus, compact the mobile dock, and reload on `404` after takedown/delete.

### Fixed

- Bounded 404 seals to at most 4 names of 4 syllables, prevented retry-key takeover of pending staged publishes, made D1 rate-limit writes conditional (`WHERE hits < ?`), capped `/live` room sockets with reconnect jitter, and required `Origin` on `/v1/count`.
- Cron `sweep()` isolates per-Plop errors and `purge()` checks expiry before deleting R2 objects or uploads.
- Waitlist releases daily mail slots on Resend failures, normalizes dot/`+suffix` email variants for the daily cap, and re-runs confirmation on `hashchange`.
- Fixed the Free plan `"Copy agent prompt"` button, drop-page orphan deletion and `sessionStorage` persistence, light-theme contrast and `theme-color`, short-row CSV padding, encrypted PDF messaging, WASM init retry, and consistent version reporting across OpenAPI and MCP.

### Added (earlier)

- Seven pages explain how an agent shares one kind of file: `/html-to-link`, `/open-html-on-phone`, `/pdf-to-link`, `/markdown-viewer`, `/csv-viewer`, `/share-claude-artifact` and `/agent-sites`. Each has a Markdown copy at the same address with `.md`. The sitemap, `robots.txt`, `/llms.txt` and the document search include them.
- `/markdown-viewer` and `/csv-viewer` open a file in the browser, without an upload. **Get a link** uploads a `.md` or `.csv` file of up to 1 MiB, and the reader can delete the link on the same page.
- The CSV table also reads files with semicolons or tabs.
- The hosted service counts copied prompts and opened files on the use case pages. A count holds only the address of the page. Links from the browser viewer have the channel `web`.
- The footer of each page links to the use cases, the parts of the home page, the agent documents and the source code.
- `/llms.txt` ends with a list of links to the documents.
- `GET /.well-known/search?q={query}` searches the agent instructions, the HTTP guide, the questions and the prices, and returns Markdown. It never returns a Plop. The site pages and the Markdown documents name the endpoint for agents.
- `robots.txt` has Content Signals. AI agents may use every page that they can read as input. Search engines may index the public documents, but not Plops. No content is for model training.
- The hosted service counts publishes, updates, extensions, deletions and browser views, and keeps the counts for three months. An event holds keyed codes, never a network address, a link, a title or a file. A self-hosted copy records nothing unless you add the `METRICS` binding.
- The pages give tools to an agent in the browser through WebMCP. A Plop page has `read_plop` and `open_file`. The home page has `search_docs`. No tool publishes, changes or deletes a Plop. The hosted service takes part in the Chrome origin trial, so the tools need no flag.

### Changed

- **Remix with agent** covers every file of a Plop. Before, its prompt named only the open file. The `.json` view gives each file a download `url`.
- `robots.txt` opens every page to the crawlers that make a link preview (X, Facebook, LinkedIn, Slack, Discord, Telegram, Pinterest, Microsoft and Google Messages). It also opens every page to the AI agents that open a link for a person (ChatGPT, Claude, Perplexity, Mistral, Google, Meta AI and DuckDuckGo). Each crawler has a group with `Allow: /`, so a Plop can have a card on X.
- Search engines and the crawlers that train models read the last group, as before. That group now also allows the card image, the site assets, the API, the package archives, `/mcp`, `/health` and the home page with a query.
- The waitlist email names the plan, says that a spot is free, and has a clearer subject. Its link works for 7 days, not 3, and opening it confirms the spot. The home page tells people to look in the spam folder.
- The Markdown link in the head of a Plop page points to its `.md` view. An agent that follows the link reads the Plop and not the skill.

### Fixed

- The answer about privacy says that Ploplet asks search engines not to read Plops. Before, it said that they do not index them, which Ploplet cannot promise.
- Screen readers skip the logo drawing. Its link already has a name.
- A request over `http://` moves to the `https://` address with 301, or with 308 when it has a body. Before, the Worker returned 404.
- Each page has a `description` tag.

### Security

- An upload that ends after a delete no longer leaves its bytes in storage. The cleanup job also deletes stored files that belong to no Plop.
- Hostile Markdown no longer uses many seconds of processor time. A text file above 1 MiB shows as plain text.
- Uploads and large text files stream, so they no longer fill the memory of the Worker.
- The home page card renders once for each Worker instance, and each render frees its memory.
- Publish also refuses shortcuts and script files that a computer runs on a double-click, for example `.url` and `.command`. A dot or a space at the end of a name no longer hides its type. A `.js` file downloads as `.js.txt`.
- A commit no longer resets the cap on pending uploads.
- The waitlist stores an address only after its owner confirms it by email.
- The release workflow gives the npm identity to the publish job only, and it pins each action to a commit.
- `/SKILL.md` no longer names fixed directories in `/tmp`.

## [0.0.7] - 2026-12-22

### Added

- `--dry-run --json` prints structured JSON with file paths, sizes, SHA-256 digests, transport mode, entry file, and sensitive-file flags.
- `--update <link> --extend` extends expiry to 72 hours from now (up to 30 days) right after an update.
- `--retry-key <key>` lets agents safely retry an interrupted publish without creating a duplicate Plop.
- `ploplet export <link>` and `PLOPLET_WRITE_TOKEN` allow updating, extending, and deleting Plops from ephemeral or CI machines without local saved credentials.
- Dynamic `1200×630` Open Graph PNG cards (`/og.png` and `/<slug>/og.png`) rendered with `@resvg/resvg-wasm` featuring the mascot, kana link seal, and explicit `--title`, cached in R2.
- "Remix with agent" is the first item in the viewer menu, copying a handoff prompt with the source file download link and Ploplet re-upload instructions.

### Changed

- `/SKILL.md` documents sandbox environment variables (`npm_config_cache`, `PLOPLET_HOME`), proxy fallback, built-in rendering (HTML, Markdown, JSON, CSV, images, PDFs, video), and the exact SHA-256 of the fallback package archive.

## [0.0.6] - 2026-12-21

### Added

- `ploplet extend <link>` and `POST /v1/extend` set the expiry to 72 hours from now. A Plop expires at most 30 days after its first publish. The MCP endpoint has a `ploplet_extend` tool.
- `--update` takes the link or its four names, as well as the id.
- `--json` prints `id`, `url`, `version` and `expires_at` for a publish or an extend. `list --json` prints a JSON array.
- `--entry <path>` selects the entry file.
- An update with less than a day left prints the `extend` command.
- The home page answers common questions, also as FAQPage data.

### Changed

- The site has a new design. Each link has its own seal, drawn from the kana of its four names. The home page, the 404 page and the viewer menu show the link, its status and its seal. Dark is the default theme.
- `robots.txt` allows the home page and the agent documents. Viewer links stay blocked.
- `/SKILL.md` says that standard output holds only the link, and that an update keeps the expiry.
- Open viewers show a later expiry after an extend.
- `/SKILL.md`, `/http.md` and the MCP tool name an exact package version, for example `npx -y ploplet@0.0.6`. `npm run deploy` stops until npm has that version.
- The cleanup job runs every 10 minutes and works through a backlog in batches.
- An image or a PDF in the viewer loads from its own address. Files larger than about 125 KB no longer fail.

### Security

- The write token, the Plop id and each upload ticket are an HMAC with the Worker secret `PLOPLET_SECRET`. A client that knows a `retry_key` can no longer compute them. Set the secret before you deploy.
- A repeated create returns the write token only within 15 minutes of the first publish.
- A pending answer repeats `retry_key` only when the server made the key.
- `ploplet_status` needs the write token.
- `ploplet delete <link>`, `POST /v1/delete` and the `ploplet_delete` MCP tool delete every version and file at once.
- An older version stops serving 5 minutes after a newer one commits.
- Each address can make 60 publish calls in an hour, and one IPv6 /64 network counts as one address. Rate-limit buckets store an HMAC, not a plain hash of the address.
- Pending uploads of one Plop are capped at 200 files and 40 MiB. A repeated upload of stored bytes writes nothing.
- Publish refuses programs, installers, disk images and macro documents.
- File names cannot hold invisible format characters, such as a right-to-left override.
- The preview origin refuses requests with a `Referer` from another site.
- The command line refuses files whose names suggest keys or passwords, unless you add `--include-sensitive`.
- Every response has `X-Content-Type-Options: nosniff`. HTTPS responses have `Strict-Transport-Security`. The `.md` view has a sandbox Content Security Policy.
- The production Worker writes no invocation logs.
- A release workflow publishes the npm package with provenance through trusted publishing.

## [0.0.5] - 2026-12-20

### Added

- `--title <text>` gives a Plop a title.
- The 404 page shows the full link, so readers can copy it into a bug report.

### Changed

- The home page examples are regular Plops with long-lived links. The `/examples/<key>` route is gone.
- New links are four generated names, for example `rayuka-kinato-sunaki-oneko`. They replace the `<name>-<token>` and `/p/<id>` formats. Links in the old formats stop working.

## [0.0.4] - 2026-12-19

### Changed

- The project is open source under the MIT License.
- The npm package lists the repository and the issue tracker.

## [0.0.3] - 2026-12-19

### Changed

- The main command is `npx -y ploplet`. The command prints this form in its hints.
- `/SKILL.md` covers the command line only. The HTTP requests moved to `/http.md`.
- `/ploplet.tgz` always serves the current archive.
- The home page prompt is one line.

## [0.0.2] - 2026-12-19

### Changed

- After a publish, the command prints one confirmation with the file count and the expiry.
- The link is on its own line, so people can copy it and scripts can read it.
- `ploplet list` shows how to update each Plop.

## [0.0.1] - 2026-12-18

### Added

- First release of the command line. It publishes a file or a folder, then checks the stored files against yours.
- `--update`, `--dry-run` and `list`.
- The command saves update credentials on your computer.

[Unreleased]: https://github.com/nibzard/ploplet/compare/cli-v0.0.9...HEAD
[0.0.9]: https://github.com/nibzard/ploplet/compare/cli-v0.0.8...cli-v0.0.9
[0.0.8]: https://github.com/nibzard/ploplet/compare/cli-v0.0.7...cli-v0.0.8
[0.0.7]: https://github.com/nibzard/ploplet/compare/cli-v0.0.6...cli-v0.0.7
[0.0.6]: https://github.com/nibzard/ploplet/compare/v0.0.5...cli-v0.0.6
[0.0.5]: https://github.com/nibzard/ploplet/compare/v0.0.4...v0.0.5
[0.0.4]: https://github.com/nibzard/ploplet/compare/v0.0.3...v0.0.4
[0.0.3]: https://github.com/nibzard/ploplet/compare/v0.0.2...v0.0.3
[0.0.2]: https://github.com/nibzard/ploplet/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/nibzard/ploplet/releases/tag/v0.0.1
