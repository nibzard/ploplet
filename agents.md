# Ploplet (`ploplet.xyz`) — Agent Instructions

Read the [shared account and publication contract](../letware/spec.md) and the [Ploplet paid plan](paid-plan.md) before implementation. The website defines the offer.

> **Role in the unbundled trio:** **Publish** (Build #1).
> Siblings: [`plotlet`](../plotlet/spec.md) (`plotlet.xyz`, Own) and [`passlet`](../passlet/spec.md) (`passlet.xyz`, Exchange).
> Read [spec.md](./spec.md) and [../letware/architecture.md](../letware/architecture.md) before proposing or writing code.

## 1. Architecture & Stack

* **Platform:** Cloudflare Workers (TypeScript, ESM, `nodejs_compat`), D1 (SQLite), R2 (presigned direct upload), required `LiveRoom` Durable Object (WebSocket live-reload only).
* **Shared baseline rule (`src/core/`):** Implement the 6 generic primitives (`preview.ts`, `r2.ts`, `ax.ts`, `mcp.ts`, `auth.ts`, `ui.ts`) inside `src/core/` with **zero imports of `plop`-specific tables, routes, or types**, so they extract cleanly into version-pinned `@letware/core` when building `plotlet`. Follow the shared repo layout in [../letware/architecture.md](../letware/architecture.md).
* **Integrations:** Cloudflare Email Sending through Letware accounts (local test inbox), Polar (paid retention tier), Streamable HTTP MCP (2025-06-18), zero-dependency Node 22+ CLI.
* **Quality gate:** `npm run build && npm test && npm run lint` (Vitest + `@cloudflare/vitest-plugin` + `better-sqlite3`, ESLint). Apply D1 schema changes via numbered migrations in `migrations/`.

## 2. Hard Complexity Ceilings (Bitter Lesson Discipline)

* **≤ 6.5k LOC** of application code across `src/` and `cli/` (excluding marketing/landing pages such as `src/landing.ts`, and operator scripts in `scripts/`).
* **≤ 5 D1 tables**, **≤ 4 MCP tools** (`ploplet_publish`, `ploplet_extend`, `ploplet_delete`, `ploplet_status`), **≤ 1 cron job**, **≤ 1 Durable Object** (`LiveRoom`).
* **One noun:** `Plop`. Never re-introduce Drops, Workspaces, Projects, Organizations, Vouchers, Showcases, Runbooks, or custom `ax.drop.v1` manifest ceremonies.
* **Delete, don't flag-hide:** Remove unused code paths rather than keeping dark features behind flags. Git history is the archive.
* **Zero-heuristic bloat:** Rely on smarter models and standard web primitives (HTTP, URLs, Markdown, HTML) instead of custom office-file parsers or rigid multi-step protocols.

## 3. Security & Isolation Invariants

* **Origin separation:** App origin (`ploplet.xyz`) MUST be separate from isolated preview origin (`preview.ploplet.xyz`).
* **Iframe sandbox & CSP:** Untrusted HTML renders in `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">`—**never** `allow-same-origin`. Enforce strict `PREVIEW_CSP_HTML` / `PREVIEW_CSP_STATIC`, `Vary: Accept`, and `Vary: Sec-Fetch-Dest`.
* **Fail-closed auth & uniform 404:** Always verify ownership/capability before emitting resource state or error details (prevent cross-owner reason leaks).
* **Safe magic links:** Never consume single-use magic-link tokens on `GET` (mail scanners pre-fetch `GET` links). Render a confirmation form and consume on `POST`.
* **Trust readiness:** Ship a real `/robots.txt` that lets any AI read a link that a person shares, and declines crawlers that collect Plops for search or training (exception: `Google-Extended`, because Gemini needs it), and finalized (non-placeholder) legal pages before public launch.

## 4. Hard-Won Publishing & Dogfooding Invariants (Inherited from AXINBOX)

1. **1-call publish & zero-token byte transfer:** Support one-call `POST /v1/publish` for small inline artifacts (up to 30,720 bytes), and presigned R2 `PUT` / local file path / CLI for anything larger so model tokens never carry raw file bytes.
2. **Sanitize display names server-side:** Never reject `&`, `—`, or Unicode in titles—normalize/fold cleanly server-side and return the stored name. State any real constraint in the tool description.
3. **Surface the shell-legal HTTP path:** MCP tool descriptions and `/http.md` (linked from `/SKILL.md`) MUST document the direct HTTP/presigned upload flow so agents never invent broken shell JSON-RPC pipes.
4. **Ignore browser-extension iframe noise:** Preview verification/telemetry must ignore `chrome-extension://` and `moz-extension://` `SecurityError` exceptions on sandboxed storage.
5. **Gate client exit codes on server verdict:** The CLI and MCP tool must never print a live URL and exit `0` when the server marks the publish failed or blocked.
6. **Agent discovery & recovery baseline:** Maintain one shared discovery source powering `GET /` (`Accept: text/markdown` + HTML `<link rel="alternate" type="text/markdown" href="/SKILL.md">`), `/agents.txt`, `/SKILL.md`, `/llms.txt`, `/.well-known/ploplet.json`, `/v1/limits`, `/openapi.json`, and `/health`, plus `Accept: text/markdown` negotiation (`Vary: Accept`) on Plop pages. Every 4xx/5xx JSON error must return `{ code, message, next_action, docs_url }`, and anonymous publishing requires no account. At Pro launch, obtain a private claim through the creator client.
7. **Keep a `DOGFOODING.md`:** Once code exists, maintain an append-only `DOGFOODING.md` and read it before modifying publish or preview flows.

## 5. Design Register

Follow the [Letware design system](../letware/design.md) for shared parts. This product's accent is `#C8361B` vermilion, the color of a seal. Keep brand values in `src/brand.ts`. The 2026-12 redesign ("Night") is recorded in [notes/redesign-2026-12.md](notes/redesign-2026-12.md).

* **Every element has a job.** No decoration that explains nothing, no device mockups, no abstract hero objects.
* **The seal.** A link is four names of three kana syllables, so each link has its own vermilion seal (`src/core/seal.ts`): a 4 × 3 grid, read right to left and top to bottom. The seal means "published and verified". The mark is the seal that spells Ploplet (プロプ, レット). Kana are a visual element only; never put Japanese text in copy.
* **The name card.** Show a link as a card: the address in monospace, the real status (`v3 · live · expires in 72 h`) and its seal.
* **Plop, the character.** The drop character in `public/assets/plop-*.webp` shows product states: stamp, paste, upload, live, sad (404). Use the existing art; do not redraw it in a new style.
* **Themes.** Dark (`#0E0D0C` sumi ink, `#F4EFE6` washi text) is the default. Light uses the washi canvas. Users pick Dark, Light or System; `letware.theme` in localStorage stores the choice. Tokens use `light-dark()` in `palette()` (`src/core/ui.ts`).
* **Glass** only for things that float over content: the nav capsule, name cards and the viewer dock.
* **Typography:** Newsreader Display (self-hosted, `public/assets/`, OFL) for `h1` and `h2`; the system sans stack (`-apple-system, "Segoe UI", Inter, Roboto, Arial`) for text; monospace for prompts, links and code. Do not lead with `system-ui`.
* **UX discipline:** 44 × 44 px minimum interactive target size, load-triggered CSS animations that end visible (`prefers-reduced-motion` safe), plain human language (no internal jargon or HTTP verbs in primary UI), and honest retention copy.
