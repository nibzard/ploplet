# Ploplet (`ploplet.xyz`) — Spec

> **Plop what your agent made. Get a live link.**
> Build order: **#1** in the unbundled AXINBOX family (`ploplet` = Publish, `plotlet` = Own, `passlet` = Exchange).

## 1. Why Ploplet Exists

Native lab artifacts (Claude Code Artifacts, ChatGPT Canvas/Sites) lock outputs inside a single vendor or organization, require accounts, and treat headless/CLI/multi-agent runs as second-class. AXINBOX v1 solved cross-vendor publishing, then buried it under 89k LOC, 118 D1 tables, 35 cron jobs, and 18 MCP tools—with 90% of features at zero production usage.

Ploplet unbundles the core publishing primitive into a razor-sharp, Bitter-Lesson utility: **any agent, CLI, or script publishes a file or folder in one call and gets a fast, isolated, live-updating URL.**

## 2. Core Model (1 Noun)

* **Plop** (`/p/:id`) — a content-addressed, immutable versioned snapshot of one or more files behind a single stable URL.
  * Updated in place using a scoped write token (`plp_w_...`).
  * Optional claim/save transitions an anonymous Plop into an owner's account (`owners`).
  * Optional password gate for private sharing.

## 3. Hard Complexity Ceilings

Ploplet stays small forever so it can be maintained effortlessly and forked cleanly as the foundation for `plotlet` and `passlet`:

| Dimension | Hard Ceiling |
| --- | --- |
| Source size (`src/` + `cli/` + `mcp/`) | **3k–5k LOC** |
| D1 tables | **≤ 5** (`plops`, `plop_versions`, `plop_objects`, `owners`, `rate_buckets`) |
| MCP tools | **≤ 2** (`ploplet_publish`, `ploplet_status`) |
| Cron jobs | **≤ 1** (TTL expiry & R2 garbage collection) |
| Durable Objects | **≤ 1** optional `LiveRoom` (strictly for pushing `plop_updated` crossfade swaps) |

If a proposed feature cannot fit inside these ceilings, it belongs in `plotlet` or `passlet`—or nowhere.

## 4. Core Flows

1. **One-call publish (zero-token byte transfer):**
   * Small inline payloads (< ~30 KB) publish in one unauthenticated call via `POST /v1/publish` or `ploplet_publish`.
   * Larger files or directories (> ~30 KB) use presigned R2 `PUT` URLs or the zero-dependency CLI (`npx ploplet ./out` / `ploplet ./out`), so model tokens never carry raw file bytes.
   * Returns `{ id, url, claim_url, write_token, version, expires_at }`.
   * Default anonymous TTL: **72 hours**, **20 MiB** max per anonymous Plop.
2. **In-place live update:**
   * `POST /v1/publish` with `{ id, write_token }` commits a new immutable version snapshot and broadcasts `plop_updated` over `LiveRoom` so open browsers swap via a double-buffered iframe crossfade without losing the URL.
3. **Safe isolated rendering + dual-mode agent read:**
   * Untrusted HTML renders on a separate preview origin (`preview.ploplet.xyz`) inside `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` (never `allow-same-origin`).
   * Native browser rendering for HTML, Markdown, CSV, JSON/JSONL, images, plain text, plus optional client-side PDF.js view.
   * Any agent fetching `/p/:id` with `Accept: text/markdown` (or `/p/:id.md`, with `Vary: Accept`) receives clean Markdown metadata and primary text content.
4. **Lightweight save & retention:**
   * Anonymous Plops expire at 72 hours (honest countdown badge).
   * Magic-link sign-in (confirmed via `POST`, never consumed on `GET` so mail-client pre-fetch cannot burn the token).
   * Free account keeps saved Plops 30 days; optional Polar paid tier ($5/mo) keeps saved work permanently with higher caps.

## 5. Impeccable Agent Experience (AX)

A first-time user with **no MCP configured, no CLI installed, and no account** must be able to tell any AI agent *"publish this on `ploplet.xyz`"* and get a working live URL on the first try.

1. **3-Layer Agent Distribution Contract (Zero-Setup → Portable Skill → Anonymous MCP):**
   * **Layer 0 (Bare Domain / HTTP):** `GET https://ploplet.xyz/` with `Accept: text/markdown` (`Vary: Accept`) returns a concise quickstart with a copy-pasteable 1-call `curl` publish command and presigned fallback; plain `GET /` HTML embeds `<link rel="alternate" type="text/markdown" href="/SKILL.md">` and a compact agent quickstart disclosure. Standard machine endpoints come from one source of truth: `/agents.txt`, `/SKILL.md`, `/llms.txt`, `/.well-known/ploplet.json`, `/.well-known/agent-skills/index.json` (with `sha256`), `/v1/limits`, `/openapi.json`, `/health`.
   * **Layer 1 (Portable Skill):** `https://ploplet.xyz/SKILL.md` conforms to `agentskills.io` (YAML frontmatter + explicit safety constraints so `openclaw skills verify` passes), packaged cleanly for OpenClaw (`ClawHub` `@letware/ploplet`), Hermes Agent (`hermes skills install`), OpenAI Dots (`agents/openai.yaml`), Claude, and ChatGPT.
   * **Layer 2 (Anonymous-First Remote MCP + Skills over MCP):** `https://ploplet.xyz/mcp` exposes `ploplet_publish` and `ploplet_status` **anonymously without an OAuth or signup wall first** (safely rate-limited), upgrades via OAuth PKCE for claimed accounts, and ships **Skills over MCP** so pasting one URL in Claude Desktop, ChatGPT Desktop, Grok Bot (`grok.com/connectors`), or OpenAI Dots delivers both tools and instructions immediately.
   * **Messaging-gateway hygiene:** Crisp OG cards and single-URL + 1-line summary outputs so links render cleanly in Telegram, WhatsApp, Discord, and Slack (primary surfaces for Hermes Agent, OpenClaw, and OpenAI Dots). See [../letware/growth.md](../letware/growth.md).
2. **Anonymous-first → claim-later (zero signup wall):**
   * Unauthenticated `POST /v1/publish` works immediately and returns `{ id, url, claim_url, write_token, version, expires_at }` (72h TTL, 20 MiB cap).
   * The human views the live link immediately and clicks `claim_url` only if they want to keep it.
3. **Minimal token & two-link hygiene:**
   * Public `url` only views; it never transfers ownership or grants write access (`claim_url` claims, `write_token` `plp_w_...` updates).
   * Keep token prefixes to **at most 2** (`plp_w_` per-Plop write, `plp_k_` optional owner/MCP token) and explain both inline at the discovery root.
4. **Self-healing, low-token contract:**
   * Inline `POST /v1/publish` for small text payloads (< ~30 KB) with the presigned R2 `PUT` / CLI path documented right beside it so model tokens never carry large files.
   * Forgiving inputs: sanitize/fold display names (`&`, `—`, Unicode) server-side; auto-infer entrypoint (`index.html` or primary `.md`) with zero mandatory manifest ceremony.
   * Actionable errors: every 4xx/5xx JSON response returns `{ code, message, next_action, docs_url }` so agents self-recover in one turn.
   * Clean dual-mode reads: every `/p/:id` URL supports `Accept: text/markdown` (`Vary: Accept`) and `.json`.
5. **AX Done Criterion:** A fresh agent given *only* `https://ploplet.xyz`—with no MCP, no CLI, and no account—publishes a real artifact and returns a working URL in **≤ 2 turns**.

## 6. Viral & Growth Loop (Postponed Onboarding)

Ploplet uses **zero-extra-table, product-native virality**—hooking users on live value first and postponing signup/MCP setup until after they have a real link in hand:

* **Loop (*View → Fork-by-Prompt → Publish*):** Every Plop page includes a quiet footer bar with two low-friction actions: **"Open in your agent"** (copies a 1-line prompt pointing to the `.md` URL) and **"Publish yours in 1 prompt"** (points the viewer's agent at `https://ploplet.xyz/SKILL.md`).
* **Postponed claim:** Anonymous Plops work immediately for 72 hours; the honest countdown bar invites the creator to claim only after they've opened and shared the link.

## 7. Architecture & Tech Stack

* **Runtime:** Cloudflare Workers (TypeScript, ESM, `nodejs_compat`).
* **Storage:** Cloudflare D1 (SQLite, numbered migrations) + R2 (direct presigned PUT/GET) + optional `LiveRoom` SQLite Durable Object.
* **Auth & Billing:** Resend (magic-link email; local log/echo in dev) + Polar (Merchant of Record when paid tier launches).
* **Agent Surfaces:** Streamable HTTP MCP (`/mcp`, anonymous-callable + OAuth PKCE + DCR / bearer token, Skills over MCP), zero-dependency Node 22+ CLI, `GET /` (`Accept: text/markdown`), `/agents.txt`, `/SKILL.md`, `/llms.txt`, `/.well-known/ploplet.json`, `/.well-known/agent-skills/index.json`, `/v1/limits`, `/openapi.json`, `/health`, `/robots.txt` (declining AI training crawlers).
* **Performance target:** Anonymous `/p/:id` page **< 80 ms p50**, **≤ 2 D1 queries** on the critical path; warm publish-to-safe-URL **< 5 s**.

## 8. Explicit Anti-Goals (Never Build in Ploplet)

* No comments, annotations, or revision workflows (`passlet`).
* No app state, KV/SQLite store, or `postMessage` data SDK (`plotlet`).
* No workspaces, projects, organizations, team directories, or showcases.
* No growth theater: no vouchers, nudges, heatmaps, FTS search crons, or skill catalogs.
* No custom office-format (DOCX/PPTX/XLSX) diff engines or embedded editors.
* No custom password + 2FA/TOTP wizard or parallel admin auth stack.

## 9. Done Criteria for v0

* 1 MCP call or 1 CLI command (`ploplet ./out`) returns a live, isolated-origin URL in < 5 s warm.
* A fresh agent given only `https://ploplet.xyz` (no MCP, no CLI, no account) publishes and returns a working URL in ≤ 2 turns.
* Updating with `write_token` swaps open browser tabs cleanly via WebSocket.
* Anonymous `/p/:id` loads in ≤ 2 D1 queries with `Accept: text/markdown` negotiation working.
* Full local gate green (`npm run build && npm test && npm run lint`).
