# Performance audit of Ploplet

Research date: 2026-12-23. Corrected: 2026-12-24. See [Corrections](#corrections).

Niko, the audit is complete. The audit changed no code. The largest gain is in the publish path for folders, and small changes give most of it.

Five commits landed on `main` while I audited: `77346d6` to `a3628d3`, from 20:14 to 22:08. The last commit releases 0.0.8 and changes no code. I checked each finding against `a3628d3` and measured again.

## Status on 2026-12-24

Done in the working tree, not deployed: sections 1.1, 1.2, 1.3, 1.4, 1.6, the timeout of 1.7, and the limit of 3.6. The line numbers below refer to `a3628d3`, before these changes.

| Flow on the model | Before | Now |
| --- | --- | --- |
| New, one file of 8 KB | 0.64 s | 0.48 s |
| New, 10 files | 1.53 s | 0.91 s |
| New, 100 files | 8.36 s | 3.13 s |
| Again, 1 of 100 files changed | 3.57 s | 0.94 s |

The Now column is a median of 5 runs. Differences from the plan:

- The CLI keeps 12 uploads open, not 24. The gain of 24 in production is not known.
- The time limit uses the bytes of the whole publish, because the open uploads share one line.
- The limit of `/v1/count` uses D1, as the other limits do. An accepted event writes 1 to 3 rows.
- Section 1.1 needs one more condition. A file can be stored after its ticket expires, so the server skips the check only when no ticket row exists.

Section 1.5 is open. It needs a test on production R2 and your decision.

## Baseline and method

- Code: commit `a3628d3` on `main`. All line numbers refer to that commit.
- New commits: the five commits from `77346d6` to `a3628d3`, all on 2026-12-23.
- Production: public `GET` and `HEAD` requests only. I did not measure a write in production.
- Model: a scratch copy of the Worker on the local runtime of Wrangler. A pause follows each storage call. Wrangler is the command-line tool of Cloudflare. D1 is the database of Cloudflare. R2 is the object storage of Cloudflare. A Durable Object (DO) holds the live viewers of one Plop. The pause is 30 ms for D1, 60 ms for R2, and 20 ms for a DO. The D1 and R2 pauses match reads in production. The DO pause is an assumption. A test proxy adds 20 ms to each HTTP request.
- CLI: the `ploplet` command-line tool in `cli/ploplet.mjs`.
- Breakout: the largest tier in `notes/economics-and-pricing.md`, with 2 million Plops a month.
- "Model" marks a number that I measured on that copy. "Estimate" marks arithmetic from measured parts. TTFB is the time to the first byte.
- Units: `ms` is a millisecond. `KB` is 1,000 bytes. `MB` is 1 million bytes. `MiB` is 1,048,576 bytes. `Mbps` is a million bits a second. PDF is the Portable Document Format. HTTP is the protocol of the web.
- A brotli size is a local compression of the saved page at quality 11.

## The largest gains

| Gain | Now | After | Basis |
| --- | --- | --- | --- |
| Publish 100 files (9.96 MiB) | 8.4 s | 2.1 s | Model; all of section 1 |
| Publish 10 files (1.0 MiB) | 1.5 s | 0.8 s | Model; all of section 1 |
| Publish again, 1 of 100 files changed | 3.6 s | 0.9 s | Model; all of section 1 |
| Publish one file of 8 KB (near the median Plop of 8.5 KB) | 0.64 s | 0.48 s | Model; all of section 1 |
| Expired Plops that the cron job removes per day | about 13,000 | about 220,000 | Model, then estimate |
| Rows written to D1 at Breakout | 157–264 million a month, about $107–$214 | about 112–148 million, about $62–$98 | Local runtime, then estimate |
| First page of a 20.5 MB PDF at 5 Mbps | 32.8 s | 18.7 s | Browser, measured |
| Viewer page on a repeat view | 11.3 KB | 1.7 KB | Local compression |
| Home page on a repeat view | 20.4 KB | 4.7 KB | Local compression |
| TTFB of `/<slug>.json` | 152–178 ms | about 90–115 ms | Production, then estimate |
| Storage cap for one Plop | 200 MiB | 20 MiB | Code and `spec.md` at `a3628d3`; see section 3.2 |

## Fixed in the new commits

Your commits `77346d6` to `c23868f` fixed five items of my first pass:

- The server makes five R2 calls at one time (`src/handlers/publish.ts:254-262`, `329-335`).
- The CLI uploads five files at one time (`cli/ploplet.mjs:925-947`).
- The CLI stops each request after 30 s (`cli/ploplet.mjs:430-441`).
- The digest of the tgz file stays in a module variable (`src/routes.ts:48`, `212-221`).
- The cron job removes old rate buckets through an index. See `migrations/0007_rate_buckets_index.sql` and `src/index.ts:171`.

On the model, a publish of 100 files went from 37 s to 8.4 s. An update with no changed file went from 6.8 s to 0.44 s.

The same commits add four costs:

- Each new Plop reads D1 one more time (section 1.2).
- A large file fails on a slow line (section 1.7).
- Each purged Plop reads D1 one more time (section 3.1).
- Each live view writes a row to D1 (section 3.8).

Start in this order:

1. Sections 1.1 and 1.2 are small server changes with low risk. A publish of 100 files goes from 8.4 s to 6.9 s.
2. Section 1.6 is one number in the CLI. Alone it gives 5.0 s to 5.9 s for 100 files. With all changes of section 1 the time is 2.1 s.
3. Sections 1.3 and 1.4 help each update. An update that changes one file of 100 goes from 3.6 s to 0.99 s.
4. Section 1.5 removes one R2 call from each upload.
5. Section 3.1 is necessary before Breakout. The cron job removes about 13,000 Plops a day. Breakout needs about 67,000.
6. Sections 3.7 and 3.8 lower the D1 cost. Read the count in production first.

## 1. Publish path

A publish of 100 staged files makes these calls (model, counted):

| Step | D1 calls | R2 calls | HTTP requests |
| --- | --- | --- | --- |
| First `POST /v1/publish` | 6 | 100 heads, 5 at one time | 1 |
| 100 uploads | 2 for each upload | 1 head and 1 put for each upload | 100 |
| Second `POST /v1/publish` | 6 | 100 heads, 5 at one time | 1 |
| Verify `GET` of the CLI | 1 | 1 read | 1 |

That is 213 D1 calls, 401 R2 calls, and 103 HTTP requests. Each `POST` takes about 1.5 s on the model. `spec.md:64` wants a warm publish in less than 5 s.

A Plop with only inline files needs one `POST` and the verify `GET`. The `POST` makes 7 D1 calls and 1 R2 put. Inline content is limited to 30,720 bytes (`src/handlers/publish.ts:144-150`).

### 1.1 Server: skip the head loop on a new Plop

- Where: `src/handlers/publish.ts:254-262`.
- Now: the first `POST` of a new Plop makes one R2 head call for each staged file. The calls run five at one time. Each call misses, because bytes arrive only with the upload tickets.
- Change: skip the loop for a fresh Plop when the ticket query at `publish.ts:235-240` returns no row.
- Risk: low.

### 1.2 Server: fewer D1 calls on each publish

- Put the write limit, the retry lookup, and the ticket query in one D1 batch: `publish.ts:82-87`, `235-240`. Add the read of the current version on an update (`publish.ts:89`).
- Read the retry row without the expiry filter. An expired row then needs no separate read (`publish.ts:339-346`). That read costs one D1 call on each new Plop.
- Skip `dropIfGone` on a new Plop: `publish.ts:381-382`. It reads D1, and it cannot find a delete before the first version exists.
- Send `notify` with `waitUntil`: `publish.ts:384`. The response does not use its result. A failed `notify` turns a committed update into an error. The DO `extend` at `publish.ts:450` can use the same pattern.
- Result: the `POST` of a new Plop with inline files makes 3 D1 calls, not 7. On the model, one file of 8 KB goes from 0.64 s to 0.51 s.

### 1.3 Server: no head call for a file that did not change

- Where: `src/handlers/publish.ts:254-262`.
- Now: each `POST` checks each staged file with one R2 head call. A file with the digest of the current version gets the same call.
- Change: no head call for a digest that is in the manifest of the current version. The R2 key is `<id>/<sha256>`. That object exists until the Plop expires.
- Risk: low. A new Plop has no current version, so this section does not change a new publish.

### 1.4 Server: one `list` call in place of the head loop

- Where: `src/handlers/publish.ts:254-262`.
- Now: sections 1.1 and 1.3 leave one head call for each file that needs an upload. The commit of a new Plop checks each of its files. That part takes 1.4 s for 100 files (model).
- Change: when files need a check, make one `list` call with the prefix `<id>/`. Compare the size of each returned object with the declared size.
- Result: the commit of 100 files takes 0.18 s (model, measured).
- Cost: R2 bills a `list` as a Class A operation. A head is a Class B operation. Class A costs 12.5 times Class B: $4.50 against $0.36 for a million calls. One `list` in each commit costs up to about $11 more a month at Breakout (estimate). A `list` only above 12 files costs nothing more.
- Note: a Plop can hold more than 1,000 objects. That is 10 versions with 100 files, plus the Open Graph (OG) images. One page of a `list` holds 1,000 objects. Follow the flag `truncated`.

### 1.5 Server: a conditional put in place of the head before each upload

- Where: `src/handlers/publish.ts:599-603` (head) and `608-615` (put).
- Now: each upload makes one R2 head call, then one R2 put. The comment at line 597 gives the purpose of the head. A repeated upload of stored bytes writes nothing.
- Change: remove the head. Add `onlyIf: { etagDoesNotMatch: "*" }` to the put. The put returns `null` when an object exists. Then answer `uploaded` as now.
- Result: one R2 call less for each upload. A serial upload goes from about 230 ms to 180 ms (model, measured).
- Test: on the local runtime, a repeated upload and an upload with wrong bytes give the same answers. Production R2 was not tested.
- Risk: low. R2 refuses a put with bytes that do not match the digest (`publish.ts:614`). So an object at `<id>/<sha256>` has the correct bytes.
- Cost: a put is a Class A operation, and a head is a Class B operation (documented). The pricing page names no exception for a rejected put, so count it as Class A. This matters only for a repeated upload.

### Results on the model

The cells with a server change and the unchanged CLI are medians of 7 rounds. Each other cell is a median of 3 rounds, including the Now column. Every run passed the check of the CLI. The last column is the CLI with 24 uploads open at one time, with all server changes.

| Flow | Now | 1.1 and 1.2 | Plus 1.3 and 1.4 | Plus 1.5 | Plus 1.6 |
| --- | --- | --- | --- | --- | --- |
| New, one file of 8 KB | 0.64 s | 0.51 s | 0.51 s | 0.50 s | 0.48 s |
| New, 10 files (1.0 MiB) | 1.53 s | 1.19 s | 1.12 s | 1.01 s | 0.84 s |
| New, 100 files (9.96 MiB) | 8.36 s | 6.91 s | 5.70 s | 4.54 s | 2.06 s |
| New, one file of 19 MiB | 1.38 s | 1.11 s | 1.13 s | 1.07 s | 1.03 s |
| Again, 1 of 10 files changed | 1.26 s | 1.10 s | 0.98 s | 0.91 s | 0.91 s |
| Again, 1 of 100 files changed | 3.57 s | 3.40 s | 0.99 s | 0.94 s | 0.93 s |
| Again, no file changed, 10 files | 0.40 s | 0.33 s | 0.34 s | 0.34 s | 0.34 s |
| Again, no file changed, 100 files | 0.44 s | 0.38 s | 0.37 s | 0.38 s | 0.37 s |

- Only the CLI change (1.6) gives 5.0 s to 5.9 s for 100 files. It gives about 1.3 s for 10 files. The server is the unchanged one.
- A window of 12 uploads gives 2.7 s for 100 files, with all server changes.
- The local runtime is one process. The gain of a larger window in production is not known.
- Other sessions loaded the machine during some rounds. The outliers are in the maximum of a run, not in the median.
- The latencies in production can differ from the model. No publish ran in production. The ratios rest on the model alone.

### 1.6 CLI: keep more uploads open

- Where: `cli/ploplet.mjs:925-947`.
- Now: the CLI keeps five uploads open.
- Change: keep 12 or 24 uploads open.
- Result on the model: see the table.
- Risk: low. The limit of six open connections in a Worker applies to each Worker request. Each upload is its own request, so that limit does not stop the CLI.

### 1.7 CLI: the timeout for large files, and the install

- **Timeout for large files.** Each request stops after 30 s (`cli/ploplet.mjs:430-441`). That includes each upload (`cli/ploplet.mjs:929-932`). A file of 19 MiB needs about 32 s on a line of 5 Mbps. The upload stops after 30 s. The CLI starts it again one time, and it fails again. Scale the timeout with the size of the file: 30 s plus 1 s for each 100 KB. I read this in the code. I did not test it on a slow line.
- **Install.** Recommend `npm i -g ploplet` in the docs, for agents that publish more than once. A warm `npx -y ploplet` costs about 470 ms. `node ploplet.mjs` costs 43 ms (measured before the new commits).

## 2. Viewer page and preview

TTFB in production, after one warm-up request. The viewer page takes 72 ms to 94 ms. `/<slug>.json` takes 152 ms to 178 ms. A preview file takes 136 ms to 174 ms. The home page takes 42 ms to 44 ms. The first requests took 135 ms, 256 ms, and 37 ms.

### 2.1 A metadata-only `/<slug>.json` for the refresh

- Where: `src/handlers/view.ts:26-32` and `59-63`, `src/handlers/viewer.ts:238-243`.
- Now: each time the live socket opens, the viewer fetches `/<slug>.json` (`viewer.ts:240`, `278`). For a text file, the server reads up to 16 KiB of it from R2. The viewer never reads that content. So each page view costs one D1 read and one R2 read.
- Change: `/<slug>.json?meta=1` returns the metadata only. The viewer uses it. The `read_plop` tool (`viewer.ts:283-293`) keeps the full answer.
- Result: TTFB of 152 ms to 178 ms becomes about 90 ms to 115 ms (estimate). The estimate comes from the measured R2 read. The R2 read goes away.
- The check of the CLI gets the same gain. The server sends `verify_url` at `publish.ts:402`. Add `?meta=1` there. That removes one R2 read from each publish.
- Keep the refresh on open. It closes the time between the page render and the socket open.
- Alternative, not measured: the DO sends the current version to each new socket (`src/index.ts:27-36`). The viewer then needs no request when the version is the same. That removes one Worker request for each page view. It is compatible with `spec.md:35`. The DO must then store the current version.

### 2.2 Style and scripts in cached files

- Where: `src/core/ui.ts:287` (style) and `289` (scripts), and the stamp SVGs in `src/handlers/viewer.ts`.
- Now: the viewer page is 38,045 B raw and 11,262 B with brotli. 81% of the raw bytes are the style, the scripts, and the stamp SVGs. The home page is 86,313 B raw. The stamps and the mark are 52% of it.
- Change: put the style and the scripts in files with a content hash in the name. Load the stamp SVGs as image files.
- Result: a repeat view of the viewer page transfers about 1.7 KB. The home page transfers about 4.7 KB (local compression of the changed page). A first view transfers about the same bytes in more requests.
- Risk: medium. `learnings.md:524` says that a script in `/assets/` has `no-cache`. An old script can then break a page from a later deploy. A content hash in the file name solves that. The Content Security Policy (CSP) needs `'self'` in `style-src` for the style file. A script file can keep the nonce, as `dropviewer.js` does now (`src/core/ui.ts:289`).

### 2.3 The home page and the landing pages in the browser cache

- Where: `src/core/ui.ts:252` (nonce) and `294` (`no-store`), `src/routes.ts:336-419`.
- Now: each view of `/`, of 7 landing pages, of `/terms`, of `/privacy`, and of `/waitlist` renders the page. It sends `no-store` with a new nonce. The nonce is the only part that changes between requests.
- Change: a CSP with script hashes for these pages, and `Cache-Control: public, max-age=600`. The viewer page and the 404 page stay `no-store`.
- Result: a repeat view within 10 minutes loads from the browser cache. That saves 20.4 KB for the home page.
- Risk: medium. A change to a script without a new hash fails with no message. A test can compare the hashes.

### 2.4 Answer 304, and serve static files without the Worker

- Where: `src/routes.ts:134-147` (pdf.js), `174-188` (`/assets/*`), `171-172` (tgz files), and `wrangler.toml:38-41`.
- Now: pdf.js on the preview origin has no `ETag` and no `Cache-Control`. Each repeat PDF view downloads 522,395 B with brotli (production, measured). `/assets/*` answers `If-None-Match` with 200, never with 304. Each request for `/assets/*`, the tgz files, and pdf.js starts the Worker.
- Change: pass `req` to `ASSETS.fetch`. Send the `ETag` and `Cache-Control: public, max-age=86400`, and return the 304. Then add a list of exclusions to `run_worker_first` for fonts, images, tgz files, and pdf.js. A `public/_headers` file holds the headers.
- Result: static requests become free (documented) and about 4 ms to 6 ms faster (estimate). A font or an image that is older than 24 h in the browser cache gets a 304 without a body.
- No gain for pdf.js in Chrome: these headers do not stop the repeat download. The reader runs in a sandboxed frame without an origin. Chrome 157 does not reuse a cached script in such a frame. In a local test, a script with `max-age=86400` and an `ETag` was downloaded again on each of three views. Chrome sent no `If-None-Match`. The same script in a frame without the sandbox was downloaded one time. Firefox and Safari were not tested.
- Risk: a 304 from `ASSETS.fetch` has `ok=false`. The check `!file.ok` at `src/routes.ts:179` turns it into a 404. Keep `.js` files in `/assets/` Worker-first (`learnings.md:524`). Never expose `og-mascot.png` or `og-*.ttf` (`learnings.md:53`).

### 2.5 Range requests for large PDFs

- Where: `src/core/media.ts:35` (`disableRange:true`) and `src/handlers/view.ts:171-174` (the PDF reader).
- Now: the PDF reader downloads the full file before it shows the first page.
- Result at 5 Mbps (headless Chrome, median of 3). The first page of a 20.5 MB PDF shows after 18.7 s. Now it shows after 32.8 s. A 2 MB PDF shows after 3.7 s instead of 4.5 s. The measurement is from before the new commits. The loading code of the reader did not change. One error message in the reader script changed.
- On a fast network, the change is slower: 0.43 s becomes 1.78 s for 20.5 MB.
- Change: enable range loading above a size limit that you select.

### 2.6 No font preload on the viewer page

- Where: `src/core/ui.ts:286`.
- Now: each viewer page preloads `newsreader-display.woff2` (33,868 B). The browser keeps the font for 24 h (`src/routes.ts:184`). Only the title of the panel uses that font.
- Change: skip the preload when the page uses `standaloneStyle`. The font loads when the panel opens.
- Result: 33,868 B and one request less on the first viewer page view in 24 h. A repeat view already uses the browser cache.

### 2.7 Home page images as AVIF

- Where: `src/landing.ts:466` and `484`, `public/assets/*.webp`.
- Result: 252,130 B becomes 112,980 B, a drop of 55%. AVIF is an image format. The measurement is at AVIF quality 50, with sharp 0.35.5, before the new commits.

### 2.8 Small items

- **A cold `/<slug>/og.png`** waits for the render, the R2 put, and a second row read. The put is at `src/routes.ts:648`, the read at `651`. Start the second read together with the put. Gain: about 30 ms (model), one time for each version.
- **`/mark.svg`** is a constant file. The Worker renders it for each new request (`src/routes.ts:202-210`). Serve it from `public/`, with the same headers. The browser asks for it one time for each page load (measured in headless Chrome). Gain: about 1 Worker call less for each first view (estimate). A repeat view within 24 h loads the file from the browser cache. The route must leave `run_worker_first` (section 2.4). No page latency changes.
- **The 404 page** sends the full site style of 14,232 B (`src/routes.ts:621-634`). The page is 25,581 B raw and 7.2 KB with brotli. With the smaller style of the viewer page it is 5.2 KB (measured on the saved page). With section 2.2 it is 1.3 KB.
- **The og.png path** reads the full row two times (`src/routes.ts:617`, `651`). A manifest of 100 files is 11.3 KB. Minor.
- **An OG card of 800 px** halves the render CPU. 80 ms becomes 41 ms (`src/core/og.ts:392`). `notes/social-cards.md` documents 1200 px. This is a design change. The cost is small now.
- **The reader document** is rendered again for each view (`src/core/preview.ts:87`). That costs 11 ms to 12 ms of CPU per MiB of Markdown, and 0.3 ms for 16 KiB. The median Plop of 8.5 KB then costs about 0.2 ms (estimate). I measured that on Node 24, not on the Worker runtime. Only files up to 1 MiB get that formatting (`src/core/preview.ts:46`). A cache in the isolate, with the digest as its key, removes the cost on repeat views. That cache must come after the read of the Plop row.
- **A video page reads R2.** The route reads the full object first (`src/handlers/view.ts:147-150`). It reads before it looks at the type of the request. The player page and a direct visit then discard the bytes (`src/core/media.ts:136-150`). Read R2 only for a request of the video element. Gain: one R2 read less for each of those requests, about 60 ms (estimate).
- **Audio files** have no player (`src/core/media.ts:12-17`). The server reads the whole object and sends the text reader. This matters only for audio Plops.
- **A `preconnect` link** to the preview origin in the viewer page (`src/core/ui.ts:285-287`). Gain: about 30 ms to 60 ms earlier on repeat views (estimate, not verified).
- **A numbered preview URL** always returns the same bytes, but it has `no-store` (`src/core/preview.ts:92`). A private cache of 5 minutes saves bytes on repeat views. It conflicts with `learnings.md:69-70`, because a takedown must stop each read at once.

## 3. Storage, cron job, and cost

### 3.1 The cron job removes one Plop at a time

- Where: `src/handlers/publish.ts:492-512` and `src/index.ts:118-140`.
- Now: each expired Plop costs six round trips in a sequence. They are two D1 reads, one D1 delete, one R2 `list`, one R2 delete, and one D1 batch. That is 270 ms per Plop on the model. A run of 25 s removed 93 Plops. That is about 13,000 a day. Breakout needs about 67,000 a day.
- When the deadline passes in the loop of the Plops, the upload sweep of that run does nothing. See `src/index.ts:129` and `143`. The delete of the old rate buckets always runs (`src/index.ts:171-173`).
- Change: remove expired Plops in groups of 50. Read 50 Plops with their manifests. Then make one D1 batch for the upload rows. Make one R2 `list` for each Plop, five open at one time. Make one R2 delete for up to 1,000 keys, and one D1 batch for the rows. Run one group of Plops, one group of uploads, and the rate-limit delete in each cycle. Raise `plopBatches` too (`src/index.ts:113`). It stops a run after 200 Plops, which is 28,800 a day.
- Result: about 220,000 Plops a day (estimate from the measured parts). That is 3.3 times the need of Breakout. Without the `list` call, the keys come from the version manifests and the OG images. Then the capacity is about 1 million a day. The orphan sweep must then remove the objects that no manifest lists.
- Effort: medium.

### 3.2 The 20 MiB cap counts for each version

- Where: `src/handlers/publish.ts:151-157`.
- Now: ten versions can hold 200 MiB. `spec.md:37` at `a3628d3` says "20 MiB in total".
- Change: compare the total of the retained versions with the cap.
- The working tree has an uncommitted edit of that line. It says "20 MiB per version", as the code does. With that edit, the code needs no change. See section 6.

### 3.3 Files of old versions stay in R2

- Now: the cost note gives a mean Plop of 1.51 MB with 1.3 versions. A Plop can hold about 2.0 MB, and 1.51 MB of it is readable. That is about 30% more storage than the current version needs (estimate).
- `spec.md:37` says "Never silently remove retained versions". This is your decision.

### 3.4 The orphan sweep sees about 1,000 objects in each run

- Where: `src/index.ts:182-206`.
- Now: the sweep lists one page from a random start point. An orphan waits about 16.7 h with 100,000 objects, and about 69 days with 10 million (estimate).
- Change: list ten pages in each run. An orphan then waits about 1.7 h and about 7 days. The cost is about 39,000 more `list` calls a month, about $0.18.

### 3.5 One alarm write for each socket connect

- Where: `src/index.ts:34`.
- Now: `setAlarm` runs on each connect. Cloudflare bills each call as one row written (documented). That is about 30 million rows a month at Breakout (estimate).
- The plan includes 50 million rows a month for the DO. These rows count apart from the D1 rows. Reconnects add more rows.
- Change: call `setAlarm` only when the stored alarm differs. Do not skip the `setAlarm` of `extend` (`learnings.md:279-281`).

### 3.6 `/v1/count` has no rate limit

- Where: `src/routes.ts:265-272`, `src/metrics.ts:35-44`.
- Now: each request writes one data point to Analytics Engine. The check of the `Origin` header at `routes.ts:266` stops other pages. A script can send that header. A bot with 100 requests a second makes about 259 million requests a month. That costs about $62 a month in Analytics Engine and about $75 a month for Worker requests (estimates, after the 10 million that each plan allowance includes). Cloudflare does not bill Analytics Engine yet (pricing page, read on 2026-12-24). The volume of honest calls is unknown.
- For a comparison, `track()` writes about 30 million view events a month at Breakout (`src/metrics.ts:16-32`). They cost about $5.00 a month at the published price (estimate).
- Change: a rate limit for each address.

### 3.7 Each upload ticket writes 5 rows to D1

- Where: `migrations/0003_uploads.sql`, `src/handlers/publish.ts:298` (insert), `publish.ts:363` (delete).
- Now: a ticket is one row with a primary key index and two more indexes. The local runtime reports 4 rows written for each insert: the row and each index. The delete reports 1 row for each ticket. Cloudflare documents this on the page "D1 pricing" (last changed 2026-10-30). Quote: "Indexes will add an additional written row when writes include the indexed column".
- The cost note shows D1 at `$0.00` at Breakout (`notes/economics-and-pricing.md:29`). By my estimate, Breakout makes about 20 million upload tickets a month. My estimate of all D1 rows at Breakout:

| Rows | Million a month |
| --- | --- |
| Ticket inserts | 80 |
| Ticket deletes | 20 |
| Plops and versions | 20 |
| Rate buckets of the publish path | 6 to 18 |
| Live views (section 3.8) | 30 to 90 |
| Delete of old rate buckets | 0.5 to 36 |
| Total | about 157 to 264 |

- Basis (local runtime): an insert of a ticket writes 4 rows, and a delete writes 1 row. A new Plop writes 7 rows, an update 3 rows, and a purge 2.3 rows. A limit call writes 1 row for a known bucket and 3 rows for a new one. The cron job writes 1 row for each old bucket that it deletes.
- The count of buckets that end is unknown. One bucket holds the calls of one network in one hour (`src/handlers/publish.ts:532-534`). A bucket holds at most 120 live views, 60 writes, or 10 creates. So about 0.5 million to 36 million buckets end in a month (estimate from the limits). The count is high when each view comes from a different network.
- The plan includes 50 million rows a month. D1 then costs about $107 to $214 a month.
- I did not read the count in production. The list of measurements has one test for it.
- Changes, with the counts of the local runtime:
  - Use one index on `(id, digest, expires)` in place of the two indexes. Make the table `WITHOUT ROWID`. An insert then writes 2 rows: the row and the index. The check of a stored upload at `publish.ts:631-636` reads 1 row. Now it reads up to 100 rows for a Plop with 100 tickets.
  - Make `plops` and `plop_versions` `WITHOUT ROWID`. An insert then writes 3 rows for a Plop and 2 rows for a version.
  - Put the time slot in the key of a rate bucket. Make the table `WITHOUT ROWID` with no index. A count then writes 1 row, also for a new bucket. The cron job deletes a range of keys. That delete still writes 1 row for each bucket.
- Result: about 112 to 148 million rows a month at Breakout, about $62 to $98 (estimate). Without the live views in D1 (section 3.8): about 82 million to 88 million rows, about $32 to $38.
- The largest step is a ticket without a row. The cap at `publish.ts:271-279` counts the ticket rows, so this is a design change.
- The cron sweep of expired tickets loses its index when you keep one index. It then reads the full table every 10 minutes: 20,001 rows in 2 ms on the local runtime. To keep that index, add an index on `expires` next to the index on `(id, digest, expires)`. An insert then writes 3 rows.
- All the read queries of the publish path keep an index search in each variant. I checked this with `EXPLAIN QUERY PLAN`.
- Each change needs a migration. `WITHOUT ROWID` copies each row of the table. `uploads` and `rate_buckets` hold short-lived rows only. `plops` and `plop_versions` hold all live Plops.
- Limit: the counts come from the local runtime of Wrangler 4.177.0. The dollar amounts hold only if production counts the same rows.

### 3.8 Each live view writes a row to D1

- Where: `src/routes.ts:663-671`, `src/handlers/publish.ts:546-562`.
- Now: each connect of `/live` calls `limited(env, ip, "live", 120)`. That writes 1 row for a known bucket and 3 rows for a new bucket (local runtime). At Breakout, 30 million views a month write 30 million to 90 million rows (estimate). A reconnect writes another row. When a bucket ends, the cron job writes one more row (section 3.7). The viewer reconnects after 2 s to 5 s while the socket is closed (`viewer.ts:280`).
- The limit also delays the socket by one D1 call: about 33 ms on the model.
- Change A: use the Workers Rate Limiting binding for `/live` (documented). It writes no D1 row. Its period is 10 s or 60 s. The limit is approximate, and it applies in each Cloudflare location apart.
- Change B: keep D1, and use the schema of section 3.7. Each view then writes 1 row.
- The limits of a publish write about 6 million to 18 million rows a month at Breakout (estimate). The waitlist writes few rows.
- Decision for you: item 9.

## 4. Small server items

- **Delete.** `remove()` waits for the DO close, then purges (`src/handlers/publish.ts:481-482`). Run both at one time. Gain: about 60 ms (model). Before the new commits, 338 ms became 277 ms on the same two calls. The purge at HEAD makes one D1 read more, so both times are about 30 ms higher.
- **Waitlist confirm.** The handler waits for the audience sync of Resend (`src/handlers/waitlist.ts:140-150`). Resend is the mail service of the waitlist. Start the sync with `waitUntil`. Gain: 222 ms becomes 90 ms with a 200 ms stub (measured locally, before the new commits).
- **Waitlist join.** The handler makes two upserts (`src/handlers/waitlist.ts:73`, `81`). Put both in one batch. Gain: 60 ms becomes 30 ms (estimate). See the decisions.
- **Discovery documents.** They have no `Cache-Control` and no `ETag` (`src/routes.ts:61-66`, `396-412`, `422-433`). Add `max-age=300` and an `ETag`. Gain: a 304 for each repeat request of an agent.

## 5. Developer loop and platform

- `pdfjs-dist` is build-time only. Move it to `devDependencies` (`package.json:51`). `node_modules` becomes about 377 MB instead of 450 MB.
- `npm test` runs two vitest pools one after the other (`package.json:21`). Run both at the same time: 22.0 s becomes 17.8 s (measured before the new commits).
- `npm run deploy` runs the assets script two times. `package.json:26` calls it, then `npm test` at line 21 calls it again.
- Seven older `ploplet-0.0.x.tgz` files (83,688 B) deploy with each release. Keep the newest, and the versions with pinned links.
- Workers Cache for the routes without Plop data: a small gain. Give `/health` and `/v1/limits` an explicit `max-age` first. Do not combine it with section 2.4 before a billing check. Cache makes free static requests billable (documented).
- Smart Placement moves the Worker near D1 and R2. If they are far from most viewers, a view of `/<slug>.json` saves up to 60 ms to 90 ms. A publish saves 100 ms to 150 ms (estimate). If they are near, the gain is 0. Read the locations in the dashboard first.
- Note for the implementer: do not set `omit=optional` globally in `npm install`. It removes binaries that esbuild needs.

## 6. The paid plan in the working tree

Another session wrote `paid-plan.md` and edits in 9 files at 01:26. They are not committed. I read `paid-plan.md` one time. The plan sets 100 MiB and 50 versions for a Pro Plop. It changes these findings:

- **A file of 100 MiB.** The upload handler streams the bytes to R2 (`src/handlers/publish.ts:608-615`). It holds no memory. But each file goes through the Worker in one request. The documented limit for a request body is 100 MB on the Free and Pro plans of the domain. 100 MiB is 104.86 million bytes. A file at the cap is at that limit or above it. Test one file of exactly the cap, as the plan says.
- **Timeout.** Section 1.7 is then necessary. A file of 100 MiB needs 168 s on a line of 5 Mbps. It needs 42 s on a line of 20 Mbps. The CLI stops each request after 30 s.
- **50 versions.** A Pro Plop can hold 50 × 100 = 5,000 objects, plus the OG images. The purge at HEAD then needs 6 `list` pages and 6 R2 deletes with the OG images (`src/handlers/publish.ts:501-506`). A `list` in section 1.4 needs 6 pages too. Sections 3.1 and 3.3 become larger.
- **Permanent Plops and the orphan sweep.** A Pro Plop never expires, so the bucket grows. The sweep lists 1,000 objects in each run (section 3.4). The random start point has four hexadecimal digits, so there are only 65,536 start points (`src/index.ts:183`). Above about 65 million objects, one page does not reach the next start point. With 100 million objects, the sweep never reads about one third of them (estimate). An orphan there stays forever. Use a longer start point, for example eight digits. An orphan then waits about 1.9 years with one page in each run (estimate).
- **Password attempts.** The plan wants a rate limit for each attempt to unlock a Plop. Use the Rate Limiting binding for it, as in section 3.8. A limit in D1 writes 1 row for each attempt.
- **Export.** An export of every retained version reads up to 5,000 objects in one request. The limit is 10,000 subrequests for each request on the Paid plan (documented). A read of R2 is a subrequest.

## Checked, no gain

- Video Range requests. The handler passes a `Range` header to R2 and answers 206 (`view.ts:114-163`).
- The query plan of `readLink` on 10,000 Plops. Each step is an index search.
- The CLI: connection reuse (2 open connections for 13 requests). `collect()`: 45 ms to 80 ms for the largest bundle. Record writes: 5 ms to 16 ms. The start (43 ms), the retry path, and `npm_config_prefer_offline`. I measured these on the CLI before the new commits.
- `track()`: 0.045 ms to 0.09 ms for each call. Search: 0.8 ms for each request.
- The growth of the bundle: it is code for new functions.
- The `scripts/admin.mjs` and `scripts/stats.mjs` scripts.
- Cold start: no penalty in production. The first request after a quiet period took 77 ms, then 37 ms to 45 ms.
- The route of the Model Context Protocol (MCP): less than 1 ms for each serialization.

## Do not do

- D1 read replication. A replica can serve a Plop after a takedown (`learnings.md:69-70`).
- The Cache API for Plop responses. The responses are `no-store`, and `cache.put()` refuses them.
- A PDF worker. You declined it (`learnings.md:476-477`).
- A lazy import of resvg. The first `og.png` in an isolate becomes 664 ms to 713 ms instead of 179 ms (measured).
- Exclusions for all of `/assets/*` in `run_worker_first`. Keep each `.js` file Worker-first (`learnings.md:524`).
- Remove the refresh of the viewer when the socket opens. A viewer can then show an old version.
- Skip `dropIfGone` on an update. Skip it on a new Plop only.
- A `stored` flag on upload rows in place of section 1.4. The cron sweep deletes R2 keys before the rows (`src/index.ts:157`, `164`, `168`). The flag can then outlive its bytes.
- A notify message with the file list. `spec.md:35` says "Send only the version number". Change the spec first.
- Range requests for each PDF. Fast networks get slower (measured).
- Delete the old `ploplet-*.tgz` files. Links with a pinned version break.

## Decisions for you

1. Section 2.5: above which PDF size do you want range loading?
2. Section 3.3: do you want to remove the files of old versions?
3. Section 3.2: `spec.md` at `a3628d3` says "20 MiB in total". The uncommitted edit says "20 MiB per version", as the code does. Confirm that edit. Then the code needs no change.
4. The waitlist batch: addresses that hit the limit then also increase the count of the mail bucket. The count is for diagnostics only.
5. Section 1.5: a conditional put replaces the head call before each upload. The comment at `publish.ts:597` explains that head call. A conditional put keeps the same behavior. Do you agree with the change?
6. Section 2.3: a CSP with hashes in place of the nonce.
7. The size of the OG card: 1200 px or 800 px.
8. Section 3.7: do you want the migration that rebuilds the tables? Do you want tickets without rows?
9. Section 3.8: the limit of `/live` in the Rate Limiting binding, or in D1 with the new schema.

## Measurements that only you can do

1. Time one staged publish in production, with the duration of each request. That converts each number of section 1 into a production number.
2. Read the locations of D1 and R2 in the dashboard. That decides Smart Placement.
3. Read the request counts for each route. That shows the volume of `/health`, of the discovery documents, of `og.png`, and of `/v1/count`.
4. Read the rows written each month in the dashboard, for D1 and for the DO. For D1, run `npx wrangler d1 insights ploplet --sort-type=sum --sort-by writes` after one test publish. The insert of a ticket must show 4 rows on average, as on the local runtime. The delete of a ticket must show 1 row for each ticket. The delete of a rate bucket must show 1 row for each bucket. That confirms section 3.7. The command is experimental.
5. Compare the stored bytes in R2 with the readable bytes, for one week.
6. Read the size mix of the PDF previews.
7. Request a viewer page two times over HTTP/2 after you add a `preconnect` link to the preview origin. A status 103 shows that the link works.

## Limits

- The audit changed no file in the repository. This note and an entry in `learnings.md` were added on 2026-12-24.
- The audit made no write to production. It sent public `GET` and `HEAD` requests only.
- Production writes were not measured. The publish numbers come from the model.
- Each publish number on the model is the median of 3 or 7 rounds. Other sessions kept the machine busy. The outliers are in the maximum of a run, not in the median.
- Section 3.7 audits the D1 line of the cost note. I did not audit the other lines.
- Another session changed 9 files in the working tree at 01:26 and added `paid-plan.md`. I did not write them. The line references of this report are for commit `a3628d3`. I read only `paid-plan.md` and the edits of `spec.md`, `learnings.md`, and the cost note (section 6).
- Three checker agents read section 1, the first table, the list of fixed items, and section 2. They confirmed 117 statements. They found 11 problems: 1 error, 6 imprecise sentences, and 4 statements without evidence. I corrected each one. A usage limit of the agent API stopped the checkers of sections 3, 4, and 5. I checked those parts myself. I found and corrected errors in sections 3.6 and 3.7 and in the paths of two scripts.

## Corrections

A second check on 2026-12-24 compared this report with commit `a3628d3`, the raw measurements, and the Cloudflare documentation. It corrected these statements:

| Section | Before | Now | Basis |
| --- | --- | --- | --- |
| First table, 2.4 | pdf.js on a repeat view: 522 KB to 0 B | No gain in Chrome | Local test, Chrome 157 |
| 1.5 | The cost of a rejected put is documented | It is an assumption | R2 pricing page |
| 2.2 | External scripts need `'self'` or a hash | Only the style file needs `'self'` | Code |
| 2.6 | The font costs bytes on each view | Only on the first view in 24 h | Code |
| 3.1 | No mention of the limit of 200 Plops in a run | Raise `plopBatches` | Code |
| 3.6 | View events $6.75, bot $64 | $5.00 and $62, not billed yet | Analytics Engine pricing page |
| 3.7, first table | An update writes 5 rows | 3 rows; the totals follow | Local runtime, measured |
| 3.7 | "Keep three indexes" | Two indexes and the table | Schema |
| 6 | A purge needs 5 pages | 6 pages with the OG images | Code |
| 6 | An orphan waits 1.9 years | The sweep never reads about a third of the objects | Code, then estimate |

The check did not repeat the production measurements or the benchmark runs. It recomputed the medians of section 1 from the raw data, and they match.

Sources, read on 2026-12-24:

- [Analytics Engine pricing](https://developers.cloudflare.com/analytics/analytics-engine/pricing/)
- [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)
- [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
