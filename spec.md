# Ploplet (`ploplet.xyz`) — Spec

> **Plop what your agent made. Get a live link.**
> Build order: **#1** in the unbundled AXINBOX family (`ploplet` = Publish, `plotlet` = Own, `passlet` = Exchange).

## 1. Why Ploplet exists

A developer needs to open a generated report on a phone or send it to a client. Publish inline text in one request or a folder in one local command. Readers see a stable link that follows the latest committed version.

## 2. Core Model (1 Noun)

* **Plop** (`/:slug`) — a content-addressed, immutable versioned snapshot of one or more files behind a single stable URL.
  * Updated in place using a scoped write token (`plp_w_...`).
  * Optional claim/save transitions an anonymous Plop into an owner's account (`owners`).
  * The first release uses unlisted viewer links. Anyone with the link can read the files. Defer password protection until all formats enforce it.

## 3. Hard Complexity Ceilings

Ploplet stays small forever so it can be maintained effortlessly and forked cleanly as the foundation for `plotlet` and `passlet`:

| Dimension | Hard Ceiling |
| --- | --- |
| Source size (`src/` + `cli/`, excluding landing pages) | **≤ 6.5k LOC** |
| D1 tables | **≤ 5** (`plops`, `plop_versions`, `uploads`, `rate_buckets`, `waitlist`) |
| MCP tools | **≤ 4** (`ploplet_publish`, `ploplet_extend`, `ploplet_delete`, `ploplet_status`) |
| Cron jobs | **≤ 1** (TTL expiry & R2 garbage collection) |
| Durable Objects | **1** required `LiveRoom` (strictly for pushing `plop_updated` crossfade swaps) |

If a proposed feature cannot fit inside these ceilings, it belongs in `plotlet` or `passlet`—or nowhere.

## 4. Publishing and retention

1. **Create.** Call `POST /v1/publish` or `ploplet_publish` with inline content up to 30,720 bytes. For a folder run `ploplet ./out`. The client handles staged uploads. A ready result contains `{ status, id, url, verify_url, claim_url, write_token, version, expires_at }`. `verify_url` is the `url` with `.json` added. The first `write_token` stays valid for all later versions. An update response repeats no token and says so. Use `ploplet_status` for pending work.
2. **Choose the entry file.** Prefer a root `index.html`, then a single Markdown file, then a sole file. Ask for an explicit relative entry path when ambiguous. Keep relative assets under the committed version path. Never resolve a version's asset against the latest pointer.
3. **Update.** Submit the identifier, `plp_w_` write token, expected version and retry key. An owner may grant a scoped `plp_k_` token. Commit before notifying LiveRoom. Send only the version number. Fetch the current version on reconnect. Swap frames only after the new version loads. Ignore older events and keep the last working frame on a load error.
4. **Read.** Render active content on `preview.ploplet.xyz` in `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">`. Support HTML, Markdown, plain text, images, CSV and JSON files. For `/:slug.md`, Markdown negotiation and `/:slug.json`, return metadata and at most 16 KiB of primary text. Flag truncation. In `/:slug.json`, also list each file with `path`, `digest` and `size`, so a client checks its upload with one request and no browser. A request that opens a preview file as a page outside the viewer gets `404` and a short text that names the viewer link. Inside the frame, a missing file shows a short HTML page. For binary files supply type, size and download link.
5. **Limit storage.** Anonymous and free items each retain up to ten versions and 20 MiB in total. Anonymous items expire 72 hours after creation. Paid accounts start with 100 saved Plops, 100 MiB per version, 50 versions per Plop and 1 GiB total. Reject excess writes with a cleanup option. Never silently remove retained versions. Allow creators to remove old versions explicitly.

## 5. Agent access and account services

Follow the [shared contract](../letware/spec.md) for private claim delivery, upload commitment, authorization, error responses, expiry and recovery. Use the [discovery checklist](../letware/growth.md) for the domain, portable skill and Model Context Protocol (MCP) endpoints.

- Start with `https://ploplet.xyz`. A fresh agent with web and file access must complete a small example in two user turns. Test connected chat separately. Record client version and permissions.
- The home page prompt states what the user wants before it gives the address of the skill. The page asks the user to send the prompt when the agent is idle. The skill leads with the command line and keeps the HTTP requests as the fallback. Instruction text must not promise a command before its package is released. It names the error that the agent sees and the next step.
- Above a limit, the skill says to build one self-contained HTML file. It permits several Plops only for files that do not link to each other, because links cannot cross a Plop. The agent tells the user what it changed.
- Generate discovery examples and tool schemas from the same route definitions. Support Markdown negotiation with `Vary: Accept` and JSON reads. Normalize display names on the server. Keep file paths separate from titles.
- Anonymous creation requires no setup. Other operations require the rights in section 4. Never print private credentials as part of a public result.
- Use one Letware account. Send passwordless confirmation through Cloudflare Email Sending from `login@ploplet.xyz`. Consume the link only on a confirmed `POST`. Keep the product session local.
- Polar handles checkout and renewals. Charge $5 monthly or $50 annually. Letware All includes the same limits for $10 monthly or $100 annually across the suite. Free accounts save three items for 30 days each. Paid retention ends with coverage, followed by 30 days for private recovery and export. See the [business plan](../letware/business-plan.md).

## 6. Viral & Growth Loop (Postponed Onboarding)

Ploplet uses **zero-extra-table, product-native virality**—hooking users on live value first and postponing signup/MCP setup until after they have a real link in hand:

* **Viewer.** Fill the viewport with the sandboxed artifact. Keep the product header and footer on the landing page. Place a fading Ploplet button at the bottom right. Show connection status, expiry, version, file selection, download, **Copy link**, **Open in your agent**, **Publish your own** and **Report abuse** in its menu. Copy a prompt referencing the Markdown link. Support `?clean=1` and keyboard controls for presentations.
* **Postponed claim:** Anonymous Plops work immediately for 72 hours; the honest countdown bar invites the creator to claim only after they've opened and shared the link.

## 7. Architecture & Tech Stack

* **Runtime:** Cloudflare Workers (TypeScript, ESM, `nodejs_compat`).
* **Storage:** Cloudflare D1 (SQLite, numbered migrations) + R2 (direct presigned PUT/GET) + required `LiveRoom` SQLite Durable Object.
* **Account and billing:** Use the [Letware account Worker](../letware/spec.md) for identity and access to paid features. Keep resource authorization local.
* **Agent Surfaces:** Streamable HTTP MCP (`/mcp`, anonymous-callable + OAuth PKCE + DCR / bearer token, skill discovery where supported), zero-dependency Node 22+ CLI, `GET /` (`Accept: text/markdown`), `/agents.txt`, `/SKILL.md`, `/llms.txt`, `/.well-known/ploplet.json`, `/.well-known/agent-skills/index.json`, `/.well-known/search?q={query}` (public documents only, never Plops), `/v1/limits`, `/openapi.json`, `/health`, `/robots.txt` (declining AI training crawlers).
* **Performance target:** Anonymous `/:slug` page **< 80 ms p50**, **≤ 2 D1 queries** on the critical path; warm publish-to-safe-URL **< 5 s**.

## 8. Explicit Anti-Goals (Never Build in Ploplet)

* No comments, annotations, or revision workflows (`passlet`).
* No app state, KV/SQLite store, or `postMessage` data SDK (`plotlet`).
* No workspaces, projects, organizations, team directories, or showcases.
* No growth theater: no vouchers, nudges, heatmaps, FTS search crons, or skill catalogs.
* No custom office-format (DOCX/PPTX/XLSX) diff engines or embedded editors.
* No custom password + 2FA/TOTP wizard or parallel admin auth stack.

## 9. Release tests

- Publish a small report in one request and a local folder in one command. Verify a warm 1 MiB, ten-file fixture reaches a ready link in under five seconds from the test region. Record network speed and cold results separately.
- Measure median time to first byte for the warm anonymous wrapper. Target under 80 ms with at most two D1 queries. Report preview load separately.
- Test relative images, styles and scripts while publishing another version. Simulate stale updates, retries, disconnected tabs and late frame loads.
- Verify blocked uploads never print a live link. Check all representations after expiry. Retain shared files when another version still references them.
- Give a fresh agent only the home page prompt. It publishes and verifies a 2 MB report with several linked files in two user turns, with no refusal and with no upload code of its own. Run the test before each release on each model family (Anthropic Claude, OpenAI GPT, Z.ai GLM) and record the model version. Follow the [evaluation procedure](notes/release-evaluation-agent-publish.md).
- Pass the [shared release tests](../letware/spec.md#release-tests) and `npm run build && npm test && npm run lint`.
