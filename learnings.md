# Learnings

## 2026-12-14

Pin all files to one version. Test reconnects and interrupted uploads before release. See the [specification review](notes/review.md) for sources, proposed tests and open questions.

Use one command for folders. Reserve the single-request promise for inline content. See the [revised contract](../letware/spec.md) and [source checks](../letware/notes/providers-and-evidence.md).

## 2026-12-14 local bootstrap

Use `127.0.0.1:8787` for the wrapper and `localhost:8787` for the preview. The Workers test pool shares the schema within the suite. Apply the migration once per suite. See [manual checks](DOGFOODING.md) and [Worker tests](test/publish.workers.test.ts).

Wrangler advertises the preview host locally. Redirect only known browser entry points to the app. Keep writes on the app origin.
Forwarded loopback ports can change the Host header. Test static discovery through a port forward and keep data routes restricted.

## 2026-12-14 shared theme

The theme in `src/core/ui.ts` takes a `Brand` object. Ploplet values live in `src/brand.ts`. See the [Letware design system](../letware/design.md). Pass the WebSocket origin through `connect` in `page()`. Headless Chrome on this machine needs `--no-sandbox`.
Headless full-page screenshots cut off tall iframes. Check frame height with `agent-browser eval` and a scrolled screenshot instead. Wrap Markdown tables in a scroll container. Do not set `nowrap` on headers.

New viewer links use a stored name and random token. Only older rows accept the resource identifier for viewer and preview access. See [viewer links](notes/viewer-links.md).

## 2026-12-14 full-screen viewer

Keep the frame at viewport size and let each reader scroll internally. Keyboard events stay inside a focused sandbox, so hiding the controls adds a history entry for touch and keyboard recovery. See [viewer checks](DOGFOODING.md).

The [interface review](notes/ui-review.md) covers the homepage and mobile sharing menu. Test first-time readers with the controls collapsed.

Local examples need to redirect from the preview hostname to the app. Keep example assets on the preview origin. See [manual checks](DOGFOODING.md).

## 2026-12-14 · Home page redesign

- Recoloring the landing-page template (big headline, fake terminal and
  phone, card grid) did not fix it. The layout was the problem. The home
  page is now one 640px text column: heading, prompt block, example list,
  three steps.
- Theme: `palette()` in `src/core/ui.ts` holds the `light-dark()` tokens.
  Both the full pages and the standalone viewer use it. `data-theme` on
  `<html>` overrides the system setting. `letware.theme` in localStorage
  stores the choice. `#theme` is a button that cycles System, Light, Dark.
- Do not put Ploplet on a blue accent. Passlet uses `#3D4DB0`, and the
  footer dots then look the same. Ploplet stays `#B93A14`.
- `system-ui` renders as DejaVu Sans on Linux. List named fonts first.
- Local dev: example links go to `APP_ORIGIN` (127.0.0.1:8787). Test on
  that origin, or localStorage looks lost between pages.
- Open: generated previews (`src/core/preview.ts`) stay light. The
  manual theme cannot reach the sandboxed iframe without postMessage.

## 2026-12-14 · Staged uploads and examples

- 30,720 bytes caps inline content only, because inline bytes are model output. Larger files use `{ sha256, size }` plus a `PUT` per file, then the same request again. The pending call returns the same upload URLs on repeat, because each URL derives from the retry key and digest.
- A new Plop's id now derives from the retry key, so the pending call and the commit write under one R2 prefix.
- Static examples share the `ASSETS` binding with PDF.js. `run_worker_first` keeps `public/` private; only the Worker serves it.
- The `public/` PDF.js copies are build output. ESLint must ignore `public/`, or it reports thousands of errors in `pdf.min.mjs`.

## 2026-12-18 · First production deploy

- `ploplet.xyz` was already a Workers custom domain on the `ploplet`
  Worker, which ran the Letware discovery stub (`../letware/stubs`).
  Deploying `--env production` with the same name replaced the stub and
  kept the domain.
- The top-level config is now `ploplet-dev`. Wrangler does not inherit
  vars, bindings, routes or triggers into `[env.production]`, so that
  section repeats them. `assets` is inherited.
- A new custom domain (`preview.ploplet.xyz`) returned 522 for some
  minutes after the deploy while Cloudflare provisioned it. A local
  resolver can also cache the earlier NXDOMAIN. Test with
  `dig @1.1.1.1` and `curl --resolve`.
- Takedown sets `plops.expires=0`. Every read filters on expiry and every
  response is `no-store`, so no cache purge is needed.
- The wrangler OAuth token has no zone-edit scope. Use `cf` for DNS and
  Email Routing. `cf cli search` did not find Workers routes; use the
  `/accounts/:id/workers/domains` API to list custom domains.

## 2026-12-18 — Agent publish verification

- The [publish story](notes/user-story-agent-publish.md) describes a failed
  check against the viewer. The [JSON view](src/handlers/view.ts) already
  returns the version and each file's path, size, and [SHA-256 digest](src/core/r2.ts).
  A manifest comparison does not reread each stored file.
- Open question — Should the release test require a self-contained export
  when the source report exceeds the [100-file limit](cli/ploplet.mjs)?

## 2026-12-18 · Discovery: prompt, skill and release evaluation

- The home prompt states the goal of the user first: "I want to open what
  you just made on my phone." It names the skill address second. The old
  form, "Read <url> and do what it says", has the shape of injected text.
- A message that the user sends during a tool call arrives inside a tool
  result. In the session of the
  [publish story](notes/user-story-agent-publish.md), the model refused
  the prompt for that reason (ohya event 5493802). The same text as a
  normal message caused no refusal (5498658). Wording cannot change where
  text arrives. The home page now tells the user to send the prompt when
  the agent is idle.
- The skill leads with the command line and keeps the HTTP requests as
  the fallback. The npm registry is the source of truth for the release
  status: "If npm answers `E404` for the `ploplet` package, it is not
  released. Use step 2." A release flag in the code would go stale. The
  text names the error and the next step. See [src/routes.ts](src/routes.ts).
- The npm name `ploplet` was free on 2026-12-18:
  `https://registry.npmjs.org/ploplet` answered 404. `npx -y` runs the
  package that owns a name. Publish the package, or reserve the name,
  before many agents read the skill.
- A request describes a staged file with `sha256`. The `.json` file list
  names the same value `digest`. State each name next to its use. An
  agent that uses one name in the place of the other gets no match.
- A link inside a preview cannot open another Plop or another site. So a
  split report means several Plops and several links to the user, not
  parts that link to each other.
- Test the instructions, not only the text.
  [test/discovery.workers.test.ts](test/discovery.workers.test.ts) reads
  the `curl` line and the request shape from the skill, and it sends
  them. A test keeps the skill under 4 KiB. The skill has 4,019 bytes on
  2026-12-18, so 77 bytes are free. One repeated sentence left the skill
  to make room.
- Run a fresh agent on a text that you write for agents. Reading the text
  did not show seven gaps. Eight fresh subagents (`glm-5.3-flash`, Claude
  Code 2.1.331) ran the text in eight runs and found them. Seven runs
  published through the HTTP path in 2 min 18 s to 6 min 40 s, and each
  checked `verify_url`. The final text passed one run with no finding.
  - "Describe each large file" has no definition of large. The skill now
    says "Describe every file".
  - The skill did not state the default title. It is the name of the
    entry file, so a report had the title "index.html". The skill now
    asks for a short `title`.
  - The `202` response repeats the `retry_key`. The skill now says not to
    print that response. One agent then wrote a script that hides the
    key before it prints a response.
  - An update needs no upload of files that did not change. The skill now
    says so.
  - The skill did not show the body of a request with digests, or the
    place of `retry_key` in it. Step 2.1 of the skill now shows the full
    shape.
  - Above a limit, the skill listed three options with no rule. An agent
    with 122 linked pages did not know how to choose. The skill now says:
    build one self-contained file first. Several Plops are only for files
    that do not link to each other. The next agent applied the rule.
  - The `.json` list sets `truncated` for the preview text of an entry
    file over 16,384 bytes. One agent read it as a cut in the stored
    file. The skill now says what the flag means.
- The error for more than 100 files does not name the limit. The server
  answers `400 invalid_files` with a message about the format of the file
  map. Only the command line says "Limit is 100 files and 20 MiB."
- Only the first brief named the folder of the report. Each other agent
  found the folder with `find`. One brief named a folder that did not
  exist. That agent stopped and asked. It did not publish a report of
  another run.
- A brief for a test subagent needs three rules. Upload only to the local
  server. Write only inside the working folder. Do not run `papercut`.
  Two subagents without the third rule added papercut entries about the
  loopback address of the local server. Create the working folder before
  you start the subagent.
- The web reader of the model provider cannot reach a loopback address.
  Six runs tried it before `curl`. A local test has one failed call more
  in each run.
- The default Codex sandbox has no network. `codex sandbox` sets
  `CODEX_SANDBOX_NETWORK_DISABLED=1`, and `curl` to `127.0.0.1` fails with
  exit code 7. A Codex user needs the `danger-full-access` sandbox, or an
  approval, for each publish command.
- The README told the user to use the last path segment of a link as the
  identifier. That is wrong for slug links. The identifier is a UUID that
  the link does not show. The first publish prints it, and `ploplet list`
  shows it.
- Open question — Is a message that arrives during a tool call a release
  blocker? A careful model treats text in a tool result as data. A pass
  needs a normal message only. See the
  [evaluation note](notes/release-evaluation-agent-publish.md).
- Open question — The release evaluation did not run on the three model
  families (Claude, GPT, GLM). The smoke tests ran on GLM only, on a local
  server. The note has the procedure, the commands and the rows to fill.
- Open question — Above a limit, the user gets one long page in the
  place of a site. See open question 6 of the
  [evaluation note](notes/release-evaluation-agent-publish.md).

## 2026-12-18 — Command distribution

- The npm registry rejected the saved login. The [build](package.json)
  packs the command from [cli](cli/package.json). The [Worker](src/routes.ts)
  serves the archive from the app origin. This keeps the install command
  independent of ownership of the unscoped npm name.
- The [local trials](notes/release-evaluation-agent-publish.md) used the
  versioned archive. A fresh Codex session used the command when the test
  harness identified the local tools as trusted.
- Open question — Should the same package also ship on the npm registry?

## 2026-12-19 — Publish output

- The [command](cli/ploplet.mjs) can start from `node_modules/.bin/ploplet`.
  [Tests](test/cli.node.test.ts) cover that path and the last line when
  the shell combines standard output and standard error.
- Keep old versioned packages available. The [Worker](src/routes.ts)
  serves the original 0.0.1 archive alongside the 0.0.2 build.
- Open question — Should the hosted command have a stable alias?

## 2026-12-19 — Running npx from the checkout

- The private [Worker project](package.json) shared the name of the
  [published command](cli/package.json). In the checkout, npm selected
  the private project and found no executable. Naming it `ploplet-worker`
  fixed `npx -y ploplet ./pitch.md --dry-run` from the repository root.

## 2026-12-19 · Home prompt: keep it to one line

- The user found the prompt too long. The phone sentence ("I want to open
  what you just made on my phone") and the check step added nothing.
- The new prompt: "Publish what you just made with Ploplet. Read
  <origin>/SKILL.md, upload the files, and send me the link." It still
  starts with the goal, not with "Read <url>".
- The command line checks the upload, so the prompt does not ask for it.

## 2026-12-19 · Short skill, npm command and a stable archive address

- `/SKILL.md` now covers the command line only, in under 2 KiB. The HTTP
  requests, the upload check and the credentials moved to `/http.md`.
  The skill links to it for agents without a shell or Node.js.
- The main command is `npx -y ploplet`. The registry package is the same
  as `cli/` (checked by a diff of `npm pack ploplet@0.0.2`).
- `/ploplet.tgz` always serves the current archive. It is the fallback
  when npm cannot reach the registry. The Worker serves every
  `/ploplet-<x.y.z>.tgz` that exists in `public/`.
- Keep old archives: before a version bump, run
  `git add -f public/ploplet-<old>.tgz`. `npm run assets` builds only the
  current one.
- `npm publish` asks for a one-time password, so an agent cannot publish
  the package alone.
- The home steps no longer carry the idle tip. The README keeps it.

## 2026-12-19 · Open source hygiene

- The project and the npm package use the MIT License from 0.0.4. The
  registry shows the new license only after `npm publish` of 0.0.4.
- The GitHub repository is private. Private vulnerability reporting, the
  CI badge and the changelog compare links work for outside readers only
  after the repository is public.
- Deploy steps, the release steps and abuse handling moved from the
  README to [docs/operations.md](docs/operations.md).
- Tags `v0.0.1` to `v0.0.4` mark the command line releases.

## 2026-12-20 · Four-name links

- New links are four generated names, for example
  `rayuka-kinato-sunaki-oneko`. Each name is three random syllables from
  a set of 70, so four names carry 73.5 bits. See the
  [link note](notes/viewer-links.md) for the counts.
- Generate the names when the Worker creates the Plop. A fixed list of
  65,536 names would add about 450 KiB and give fewer bits.
- No backward compatibility while Ploplet is in development. The Worker
  dropped the `<name>-<token>` and `/p/<id>` formats, and links in those
  formats now return 404. Do not keep code for old formats.
- Resolved: the Letware contract now specifies the four-name format.

## 2026-12-20 · Examples as regular Plops

- The home page examples are Plops on ploplet.xyz with an expiry of
  2100-01-01. `npm run keep -- <link>` sets it. Their files moved from
  `public/examples/` to `examples/`, so the Worker no longer ships them
  as assets.
- The command line had no way to set a title, so a published example
  showed "index". `--title <text>` fixes this. It needs a CLI release to
  reach npm.
- The local database does not hold the examples. The home page links to
  them on ploplet.xyz with absolute links.
- Durable Object alarms reject dates after 2189 ("This API doesn't
  support dates after 2189"). A 9999-12-31 expiry made `/live` fail
  with 500, so the viewer showed "Reconnecting". `npm run keep` now uses
  2100-01-01.
- The 404 page shows the full link. A link copied only in part gets the
  same page in a browser, not a JSON error.

## 2026-12-20 · Agent feedback: extend, link updates, robots

- An agent could not update a Plop, because `--update` took only a UUID
  that no output shows. `--update` now takes the link. The CLI finds the
  saved record by its link, so the server needs no lookup by name.
- `extend` keeps the no-account model: the saved write token is the
  only key. `plops.created` caps the lifetime at 30 days, so an
  `extend` loop cannot turn Ploplet into permanent hosting.
- `extend` changes `expires` in place. The `LiveRoom` alarm closes
  viewers at expiry, so `extend` moves the alarm and sends a message.
  The viewer reads `expires_at` from `.json` on each message.
- `robots.txt` with `Disallow: /` hid `/SKILL.md` from crawlers that
  honor it. Viewer links sit at the root path, so the rules list each
  allowed path before `Disallow: /`.
- The home page FAQ has visible text and FAQPage JSON-LD. A data block
  with a non-script `type` does not run, so the CSP nonce does not apply.

## 2026-12-20 security review

- The write token and the Plop id derive from the client's `retry_key`.
  A guessed or reused key gives full access. Generate secrets on the
  server. See the [security review](notes/security-review.md).
- Updates and pending uploads have no rate limit, and the cron job
  deletes only 20 Plops and 50 uploads an hour.

## 2026-12-20 security fixes

- A sandboxed frame without `allow-same-origin` has an opaque origin.
  `Cross-Origin-Resource-Policy` then blocks its own subresources, so
  it cannot stop hotlinking. A pdf.js fetch from that frame sends
  `Origin: null` and needs `Access-Control-Allow-Origin`.
- `/SKILL.md` pins the CLI version. Publish to npm before you deploy.
  `npm run deploy` checks this and checks `PLOPLET_SECRET`.
- The Worker tests share `rate_buckets` within one file. Clear it in
  `beforeEach` when a test makes many publish calls.

## 2026-12-22 redesign exploration

- Link names map one-to-one to katakana, because each syllable comes
  from the kana table. The redesign uses this as its theme. See the
  [redesign notes](notes/redesign-2026-12.md).
- `tailscale serve` on this VM needs root while the config holds a
  path entry. Bind a preview server to the Tailscale IP instead.
- `agent-browser` needs `--args "--no-sandbox"` here, and an absolute
  path for `screenshot`.

## 2026-12-22 release and deploy

- `npm run deploy` does not apply D1 migrations. Run
  `npm run migrate:prod` first, as `docs/operations.md` says. The
  redesign deploy skipped it, and every Plop file returned 500 for
  about 10 minutes until `0004` and `0005` ran.
- npm trusted publishers made after 2026-09-03 allow only
  `npm stage publish` by default. A direct `npm publish` then fails
  with `403 OIDC permission denied`. Tick **npm publish** as well.
- npm accepts `--provenance` only from a public GitHub repository.
  A private mirror fails with `422 ... visibility: "private"`.
- Glass over unknown content needs about 86% opacity to keep text
  readable. The viewer dock uses it; the site glass stays clearer.

## 2026-12-22 phone hero

- Test phone layouts at the height that Safari leaves, not at the screen
  height. A 430 × 932 iPhone shows about 745 px. See the
  [redesign notes](notes/redesign-2026-12.md).

## 2026-12-22 cards on X

- `robots.txt` denies every viewer link to all user agents, so the X
  crawler never reads the card tags. X shows no card for a Plop link,
  and the card images of 0.0.7 cannot fix that. See the
  [social cards note](notes/social-cards.md).
- The Worker stores a card image in R2 on the first request. The upload
  time of `<id>/og-v<version>.png` shows whether a crawler asked for it.
  Read it with `cf r2 objects list --bucket-name ploplet-files --prefix
  <id>/`.
- `urllib.robotparser` in Python 3.12.3 reports that `Allow: /$` does not
  match `/`. The rules of Google say that it matches only the root. Do
  not trust that parser for a rule that ends in `$`.
- The first bullet describes the rules before the change of the same day.
  The next entry has the change.

## 2026-12-22 robots.txt for agents

- One group for each crawler that must read a Plop, and the group for `*`
  last. Google uses the group with the most specific name. Python uses the
  first group that matches. Both orders of parser are safe with this
  design. See the [social cards note](notes/social-cards.md).
- The query string is part of the text that Google compares with a rule.
  `Allow: /$` does not allow `/?utm_source=x`. `Allow: /?*` adds it.
- `Allow: /?` opens every Plop in `urllib.robotparser`, because the parser
  drops the empty query and keeps `Allow: /`. Check each new rule with that
  parser and with a matcher that follows the rules of Google.
- A prefix rule for one address can also start a Plop link. `Allow: /og`
  allows the Plop `/og-bbb-ccc-ddd`. Write `Allow: /mcp$` for one address.
- A request over plain `http://` got the JSON 404, because the Worker
  compares the origin with `APP_ORIGIN`. Cloudflare then served its
  Content Signals Policy text in place of the 404 for `/robots.txt`. The
  Worker now redirects the request to `https://`.
- `page()` adds `<link rel="alternate" type="text/markdown" href="/SKILL.md">`
  to each page. A Plop page must pass `alternate`, or an agent that follows
  the link reads the skill and not the Plop.
- OpenAI, Perplexity and Meta write that they keep `robots.txt` for up to
  24 hours. For X, a report of other developers says the same. A new rule
  reaches these crawlers on the next day at the earliest.
- A crawler that ignores `robots.txt` needs no group, but a wrong token
  does no harm. OpenAI, Perplexity, Meta and Google write that their
  fetchers for a user's request ignore the rules. Anthropic writes that
  all its crawlers honor them, so `Claude-User` needs its group.

## 2026-12-23 security review and fixes

- An upload can end after a delete. Delete the ticket rows before the
  files, and check for a row after each write to R2. See the
  [security review](notes/security-review.md).
- `resvg-wasm` objects need `free()`. Their memory is outside the view of
  the garbage collector.
- R2 checks `sha256` during a streamed `put`, and it stores nothing if the
  digest is wrong. The stream needs a known length, so use
  `FixedLengthStream`.
- A pattern such as `\[[^\]]*\]` takes quadratic time on a line of `[`.
  Exclude the opening character, or limit the length.

## 2026-12-23 waitlist email

- An inbox shows the subject and the first line. Put the action and the
  reason there, and put the link after them.
- After a signup, show the address and name the spam folder. The page must
  quote the real subject, so a test compares the two.
- Domain-based Message Authentication, Reporting and Conformance (DMARC) is
  a separate DNS record. Resend shows a domain as verified without it.
- `.btn` sets `display`, so it overrides the `hidden` attribute. Check page
  states in a browser, because the Worker tests do not see this.
- The confirm page works without a button. The token is in the fragment, so
  a scanner that only fetches the link confirms nothing.
- Send from an address that stays useful, `hi@ploplet.xyz`. Saved contacts and
  replies follow the exact address. Forward it, or replies are lost.

## 2026-12-23 Search for Agents

- The Worker serves `/.well-known/search`. The Cloudflare toggle crawls
  links, so it can index the example Plops and other linked Plops. Keep the
  toggle off, or the zone can answer in place of the Worker.
- The scanner needs an `Accept-Query` header or a `# Search results`
  heading. `Accept-Query` announces the HTTP `QUERY` method, which the
  Worker does not support. Send the heading only.
- Do not repeat the query in the answer. A link could put the text of a
  stranger in a document from `ploplet.xyz`.
- `/SKILL.md` has no `agent:` block, because the Agent Skills format has a
  fixed list of front matter keys. `/`, `/llms.txt`, `/agents.txt` and
  `/http.md` have it.
- Sources, read on 2026-12-23:
  [scanner skill](https://isitagentready.com/.well-known/agent-skills/search-for-agents/SKILL.md),
  [Cloudflare docs](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/).
- After the deployment of 2026-12-23, the scanner passes the endpoint.

## 2026-12-23 Content Signals

- A `Content-Signal` line belongs to its `User-agent` group. The named
  crawlers can read Plops, so they get `search=no`. The group for `*` reads
  only public documents, so it gets `search=yes`.
- All groups have `ai-input=yes` and `ai-train=no`. A signal states a
  preference. It does not block a crawler.
- Sources, read on 2026-12-23:
  [scanner skill](https://isitagentready.com/.well-known/agent-skills/content-signals/SKILL.md),
  [Content Signals](https://contentsignals.org/).
- Open question: must the public documents permit training? Models could
  then learn about Ploplet. The rule in `agents.md` declines it today.

## 2026-12-23 WebMCP

- The draft has `window.toolManager`. Chrome 157 has only
  `document.modelContext`, with one flat object. `webTool` in
  `src/core/ui.ts` supports both.
- Chrome replaces the message of a thrown error with a general one. Return
  `{ error }`, so the agent can correct its call.
- Published HTML cannot register a tool. Chrome 157 gave `NotAllowedError`
  in the preview frame. Do not add `allow="tools"` to the frame.
- `read_plop` returns the entry file only. `viewing` names the file on
  screen, which can be another file.
- Test with the Chrome flag `--enable-features=WebMCPTesting`.
- Sources, read on 2026-12-23:
  [draft](https://webmachinelearning.github.io/webmcp/),
  [Chrome documents](https://developer.chrome.com/docs/ai/webmcp).
- `WEBMCP_TOKEN` in `wrangler.toml` is the origin trial token. The home and
  Plop pages send it as `Origin-Trial`. It expires on 2027-05-25, and the
  trial covers Chrome 149 to 166. The preview origin must never send it.

## 2026-12-23 Dependency updates

- `@cloudflare/vitest-plugin` replaces `@cloudflare/vitest-pool-workers`.
  The old package gets no updates and supports only vitest 4, so npm could
  not install the Dependabot group with vitest 5.
- `typescript-eslint` 8.77 supports TypeScript below 6.1. `dependabot.yml`
  ignores later versions. Remove the rule when the limit moves.
- The tests do not render a PDF. After a `pdfjs-dist` update, publish a PDF
  to a local Worker and open it in a browser.
- Sources, read on 2026-12-23:
  [migration guide](https://developers.cloudflare.com/workers/testing/vitest-integration/migration-guides/migrate-to-vitest-plugin/),
  [setup-node releases](https://github.com/actions/setup-node/releases).

## 2026-12-23 PDF worker in the sandbox

- PDF.js runs on the main thread and logs `Setting up fake worker`. The
  preview frame has no origin, so Chrome refuses a worker from a URL.
- We keep this. A worker cut the longest block of the page from about
  125 ms to 30 ms with an 80-page PDF. That does not justify the code.
- If a heavy PDF is slow, start a classic worker from a blob that calls
  `import()` on the worker file, and set it as `workerPort`. Chrome 157
  refuses a `module` worker here. The sandbox and the policy can stay.
- The tests read only the page source, so check a worker in a browser.
- Open questions: PDFs with heavy pages, Firefox and Safari.

## 2026-12-23 Search visibility

- `robots.txt` ends with `Disallow: /`. A use case page belongs in
  `landings` in `src/landing.ts`. The routes, `robots.txt`, the sitemap,
  `/llms.txt` and the document search read that list. Add the footer link
  in `src/brand.ts`. A test fails if one is missing.
- End each `Allow` rule for such a page with `$`. A Plop link also has
  words with hyphens, so an open rule could match one.
- Claude has its own public links on paid plans, and most of them open
  without an account. Do not sell that as a difference. Claude Code with an
  API key or a cloud provider cannot publish an artifact, and Ploplet can.
  Sources, read on 2026-12-23:
  [sharing](https://support.claude.com/en/articles/9547008-share-artifacts),
  [Claude Code](https://code.claude.com/docs/en/artifacts).
- `www.ploplet.xyz` is a proxied `AAAA 100::` record. A redirect rule in the
  zone sends it to the main address. Neither is in `wrangler.toml`.

## 2026-12-23 Use case pages are about agents

- Each page in `src/landing.ts` is about a file that an agent made and an
  agent shares. A test checks the title, the text and the questions.
- The command also works without an agent. Keep that, but do not offer it on
  these pages: such uploads cost money and are not the purpose. `/SKILL.md`
  and the README document the command.
- Do not describe Ploplet as hosting.
- The document search holds one section for each page. With one section for
  each heading, these pages hid the agent instructions.
- A CSV table stops at 5,000 cells. A larger file shows as text.

## 2026-12-23 Viewers in the browser

- `src/dropviewer.js` runs in the browser and uses the same reader code as
  the Worker. `npm run assets` builds it with esbuild. Run that after a
  change, or the page serves the old script.
- The file shows in a sandboxed `srcdoc` frame. The frame inherits the
  policy of the page, so its sort script needs the nonce of the page.
- Chrome does not apply `frame-src 'none'` to a `srcdoc` frame. Safari and
  Firefox are not tested.
- The 1 MiB limit of **Get a link** is in the page only. The API keeps its
  own limits for each network.
- A script in `/assets/` has `no-cache`. An old script with a page from a
  later deploy can break the viewer.
- Codex continued a five-file Plop from the Remix prompt alone. The other
  four files stayed identical.

## 2026-12-24 — Paid plan

The [website](https://ploplet.xyz/#pricing) defines the waitlist offer. The [paid plan](paid-plan.md) records the launch scope. The [staging limit](src/core/ax.ts) is 40 MiB. Test 100 MiB through the full upload path. The [CLI export command](cli/README.md) returns credentials. Give account content export a separate action.

## 2026-12-24 Performance audit

- The [performance audit](notes/performance-audit-2026-12-23.md) lists the
  gains, the costs at Breakout and the open decisions.
- Chrome 157 does not reuse a cached script in a sandboxed frame without an
  origin. Cache headers on PDF.js do not stop the repeat download.
  Firefox and Safari are not tested.
- The bytes of an upload stay as long as its row in `uploads`, also after the
  ticket expires. A publish can skip the storage check only without a row.
- Open uploads share one line. Base their time limit on the bytes of the whole
  publish, not on one file.

## 2026-12-24 Fuzzing

The [fuzzing note](notes/fuzzing-2026-12-24.md) lists the crashes, the
fixes and the harness in `fuzz/`.

- A lookup in a plain object must use `Object.hasOwn`. The operators `in`
  and `[key]` also find `constructor`, `toString` and `__proto__`. The
  fuzzers found this two times: in the type table of `serve()` and in the
  option parser of the CLI.
- Make a title well-formed before you store it. D1 changes half of a
  character, so two answers of one retry key showed different titles.
  `toWellFormed()` needs `ES2024.String` in `lib` of `tsconfig.json`.
- The body limit of 256 KiB permits JSON with 5000 levels. Refuse such a
  value before `JSON.stringify` builds the answer.
- `HEAD` is a copy of `GET`. Start the copy from the address and the
  headers. A `HEAD` request can have a body, and a `GET` request can not.
- The Workers test runtime prints `disconnected: reader canceled` and
  `disconnected: pump canceled` when the Worker does not read a body. The
  lines are not output of the Worker. An upload that the Worker refuses
  makes more noise in a direct call, so the fuzz harness sends each upload
  through `SELF.fetch`.
- `wrangler dev --local` accepts a `CF-Connecting-IP` header from the
  client, and it treats a foreign `Host` as the preview origin. Send
  `Host: 127.0.0.1:8787` when the server runs on another port.
- Vitest hides the console output of a test that passes. Use
  `--silent=false` for a fuzzer.
- `fuzz/` is not part of `npm test`. Run the fuzzers after a change of a
  parser, of the publish flow or of the CLI. The stateful fuzzer compares
  each answer with `fuzz/model.ts`. Change the model when the publish
  contract changes, or the run reports a false finding.
- A fuzzer must treat its own errors as findings. The hostile server
  of the CLI fuzzer failed on its own deep JSON, and the run still
  reported 0 findings with exit code 0. A passing run prints no
  traceback.
- A fuzzer must exit with code 1 on a finding, and it must remove its
  files from the temporary directory. Both CLI fuzzers failed these
  rules. `fuzz/test_cli_fuzzers.py` forces the rare paths and checks
  the rules. Run it after a change of the fuzzers.

## 2026-12-24 — Retention without an expiry

- A Plop that does not expire keeps its `expires` value and sets
  `permanent=1`. Every read uses `(permanent=1 OR expires>?)`. A column
  that permits `NULL` in `expires` needs a rebuild of `plops`, and that
  rebuild risks the rows of `plop_versions` that reference it.
- SQLite cannot drop a `CHECK` constraint. To count retained versions in
  the Worker, migration `0008` rebuilds `plop_versions`. The foreign key
  with `ON DELETE CASCADE` survives the rebuild. Check that in real D1
  with `wrangler d1 migrations apply DB --local --persist-to <dir>`, not
  only in `better-sqlite3`.
- `Number(null)` is `0`. A live connection without an `Expires-At` header
  set an alarm at once, so read the header before you set an alarm.
- The Worker test output holds workerd stream warnings at `0.0.8` without
  this work: 14 `disconnected`, 4 `console warning`, 2 `client
  disconnected`, 2 `Network connection lost` and 1 `ended prematurely`.
  Compare a new run with these counts.

## 2026-12-24 — Account Worker, credentials and Pro

- The account Worker is in the Letware repository, in `account/`. Ploplet
  reaches it through a service binding. Local development needs both
  `npm run dev` sessions: the dev registry links `letware-account-dev`.
  Wrangler does not copy `[[services]]` into an environment, so
  production repeats it.
- In a Worker test, a Node function replaces a service binding. Set
  `miniflare.serviceBindings` in the options of `cloudflareTest`. It takes
  precedence over the binding of `wrangler.toml`. `test/account-fake.ts`
  is that stand-in. A test sets the plan of an account through the same
  binding.
- `AbortSignal.timeout(5000)` ends a service-binding call that hangs. The
  call then throws `TimeoutError`. One test waits five seconds for that
  reason.
- An agent credential (`lwa_`) costs one call to the account Worker on
  each request. An anonymous publish makes no call. A slow account Worker
  delays only the requests that need it.
- An account Worker that does not answer gives `503 account_unavailable`.
  An account Worker that refuses the credential gives `404`, the same
  answer as a missing Plop.
- The version limit counts the rows of `plop_versions`. The number of a
  version only grows, so read the count when the new number is above the
  limit.
- `npm run build` now type-checks each Worker test file. Three tests read
  their answers as untyped JSON, so `tsconfig.json` excludes them. Put a
  new test in a new file.
- Prettier is not a gate here. Do not run it on a file that was not
  formatted before. `src/routes.ts` alone changes 190 lines. Format only
  a new file.
- Locally, both Workers use `127.0.0.1`. A cookie ignores the port, so
  the browser sends the cookie of the account Worker to Ploplet too.
  Ploplet ignores it. Live, the two hosts differ.

## 2026-12-24 — Claims and the payment hold

Sources: the Worker tests (`test/claim.workers.test.ts`), the account
Worker source (`account/src/handlers/billing.ts` in the Letware worktree),
and the public Polar OpenAPI document (<https://api.polar.sh/openapi.json>,
version `2026-10`, read on 2026-12-24).

- SQLite `MAX(a, b)` gives `NULL` when one argument is `NULL`. A column
  that can be `NULL` needs `MAX(COALESCE(col,0), ?)`. The test found this:
  the claim link ended at once.
- In SQLite, `UPDATE ... SET x = MAX(x, ?)` works. It reads the old `x`.
- Polar gives amounts in cents. The status of a checkout is `open`,
  `expired`, `confirmed`, `succeeded` or `failed`. A checkout ends after
  24 hours. `success_url` is a GET redirect, so it proves nothing.
- The account Worker sets the plan to `pending` when a checkout starts.
  It sets the plan back to `free` only after the checkout ended and Polar
  confirmed no subscription. Ploplet must not read `pending` as a
  cancellation.
- Every test file of one run shares the stand-in for the account Worker,
  because the test config loads it once. A sign-in code works once for
  each account name. Use an account name that no other test file uses.
- `POST /signin` of the account Worker needs an `Origin` header that
  equals its own origin. Without it, the answer is `403`.
- The local mail of the account Worker is a file for each message. The
  name of the file is the address of the mail link token, not of the
  reader. Read the newest file.

## 2026-12-24 — Export

Sources: the limits page of Workers
(<https://developers.cloudflare.com/workers/platform/limits/>, read on
2026-12-24), the Worker tests (`test/export.workers.test.ts`) and the
local dev server.

- Workers Paid permits 10,000 subrequests in one request by default.
  A read from R2 or D1 is a subrequest. Workers Free permits 1,000 reads
  from internal services. An export reads each file one time, so it stops
  at 9,000 files and Plops in all, before its first byte.
- Workers Paid permits 30 seconds of CPU time in one request by default,
  and 5 minutes through `limits.cpu_ms`. Workers Free permits 10 ms. The
  CRC-32 of the ZIP writer runs at about 280 MB per second in V8 (256 MiB
  in 913 ms, Node 24). An export near 4 GiB needs about 15 seconds.
- A response body that ends with an error makes no log line on the HTTP
  path of `wrangler dev`. The client gets a short file. In the Worker
  tests, the same error through `SELF.fetch` prints three lines
  `uncaught exception`. They come from the test runner. A direct call of
  the handler prints none, so test a stream that fails through a direct
  call.
- A metric that is written at the end of a response body needs
  `waitUntil` from `cloudflare:workers`. The request can end before an
  `await` in the metric completes. `waitUntil` throws nothing when a test
  calls it outside a request.
- A `ReadableStream` with a `pull` function reads one block more than the
  reader took. A test that counts the calls of a lazy source must read
  three blocks before it asserts.

## 2026-12-24 — Dashboard

Sources: the Worker tests (`test/dashboard.workers.test.ts`) and the
local dev server in a browser.

- `hmac()` in `src/core/auth.ts` is asynchronous. A form token that is
  not awaited is a promise in a string, and the form check answers `404`.
- A bare `<button>` has no style of the site. The sheet of an account
  page styles `.act`, `.secondary` and `.primary`.
- An open `<details>` in a row of actions needs its own line.
  `flex-wrap:wrap` with `flex-basis:100%` gives it that line. In a column
  of actions, set `flex-basis:auto` again.
- An open `<details>` that spans each column of a grid needs
  `contain:inline-size`. Without it, its content sets the width of the
  columns.
- `mark()` reads `ok: undefined` as a success. Each failure must pass
  `ok: false`.
- A Worker test cannot write a file. Print a page with `console.log`, and
  run vitest with `--silent=false` to see it.
- Each POST of a dashboard page makes a live check at the account Worker.
  A GET page shows the mail address that the sealed session cookie keeps.
- The session cookie of the Worker tests lives 30 days. A test that
  prints headers shows it. Keep such output out of a commit.

## 2026-12-24 — Forms in a real browser

Sources: the Fetch standard
(<https://fetch.spec.whatwg.org/#append-a-request-origin-header>, read on
2026-12-24), CSP level 3
(<https://www.w3.org/TR/CSP3/#directive-form-action>, read on
2026-12-24), and Chrome for Testing 157 on local pages.

- A page with `Referrer-Policy: no-referrer` sends `Origin: null` with
  each POST of a form. A form check that needs the origin of the site
  refuses that form. `curl` and `SELF.fetch` set the header themselves,
  so they cannot show this. Account pages use `same-origin`.
- A `<meta name="referrer">` sets the policy of the document again. It
  overrides the header of the response. Keep the two equal.
- Chrome applies `form-action 'self'` also to the redirect that follows
  a POST of a form. The target gets no request, and the network list
  shows `ERR_ABORTED`. A form that ends at another address needs that
  address in `form-action`. The account Worker names one address: the
  product callback, or the callback of a command line on this machine.
- Ploplet does not know the address of Polar when it makes a page. So a
  form of Ploplet cannot end there. The answer to the POST is a page that
  goes on with a link, and with a script that uses `location.replace`.
  A script navigation is not a form action.
- A click from a script has no user activation. The Clipboard API then
  refuses, and the button shows "Copy failed". A click of the browser
  tool works. Use it for a check.
- Chrome without a window saves a download to `~/Downloads`. Remove the
  file after the check.
- The consent page of the account Worker ends at a loopback address of
  this machine, so its `form-action` names that address. The pattern of
  the callback is `^http://(?:127\.0\.0\.1|\[::1\]):\d{1,5}/callback$`.

## 2026-12-24 — Password of a Plop

Sources: the OWASP password storage advice
(<https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html>,
read on 2026-12-24), CSP level 3 (<https://www.w3.org/TR/CSP3/>, read on
2026-12-24), the Worker tests, and Chrome for Testing 157.

- OWASP advises 600,000 rounds for PBKDF2 with SHA-256. One derivation
  takes about 76 ms in the local Workers runtime. The Free plan of
  Cloudflare Workers allows 10 ms of processor time, so an unlock needs
  the Paid plan.
- A sandboxed frame without `allow-same-origin` never sends a `Referer`.
  So a pass in the address of a file does not leave with a request for a
  file of another site. CSP level 3 has no `referrer` directive.
- Published content can still send its own frame to another site, and
  give its address to it. That gives away the pass of one Plop for at
  most 12 hours. The cookie and other Plops stay out of reach.
- In the Worker tests, a close from the server arrives as an `error`
  event, "Network connection lost.", without a `close` event. Attach an
  `error` listener, and poll `readyState` for `3`.
- `.text()` on a body with `application/octet-stream` prints a warning in
  the Worker tests. Decode its `arrayBuffer()`.

## 2026-12-25 — Account commands of the CLI

Sources: the CLI tests, and a run against both local Workers.

- `export` printed the write token before this branch, and scripts can
  depend on it. So the archive has its own command, `download`.
- The account credential is in one file, `account.json`. The record of an
  owned Plop names the account only. A sign-out then ends the access of
  the machine in one place.
- The CLI saves the claim code before it waits. A run that stops early
  can then collect the update key later. The server gives this key one
  time.
- A saved record keeps the limits of the last publish. A change of the
  retention makes them wrong, so `keep` removes them.
- To see a page with Pro locally, set `state`, `price`, `start`, `end`
  and `renew` of the `billing` row in the local account database. A
  failed read of Polar leaves such a row active for a time.
- In a flex or grid row, a `button` centers its text and a link does
  not. Set `justify-content` on both.

## 2026-12-25 — Metrics of the paid plan

Source: the
[aggregate functions of Analytics Engine](https://developers.cloudflare.com/analytics/analytics-engine/sql-reference/aggregate-functions/),
read on 2026-12-25.

- The dataset `ploplet_events` holds two shapes of rows. `track` and
  `count` write one, and `mark` writes the other. `npm run stats` read
  both as one shape. Each account event would have counted as a publisher
  with the name `ok` or `no`. The report now selects rows by event name,
  and a test checks that the two lists share no name.
- `quantileExactWeighted(q)(column, _sample_interval)` gives a percentile
  that respects the sampling.
- Open question: the new queries ran on a local D1 database only. The
  Analytics Engine queries did not run, because they need the production
  account.
- A worker test that takes 3 seconds can pass the default limit of 5
  seconds on a busy computer. The limit is 20 seconds now.

## 2026-12-25 — Limits and rollback of the paid plan

Sources: a run against the local Worker, `wrangler d1 time-travel --help`,
and the code of the cleanup job at release 0.0.9.

- The 100 MiB limit is for one version. The plan proposed that reading.
  50 full versions then hold 5,000 MiB in one Plop.
- A Worker from before accounts deletes each Plop whose `expires` is in the
  past. It does not know `permanent`. So a rollback past that release
  destroys permanent Plops. The runbook has a check for that.
- D1 can go back in time (30 days with Workers Paid). R2 cannot bring back
  a deleted file. A restored row can then name a missing file.

## 2026-12-25 — A payment and the older Plops

Source: decisions of the owner on 2026-12-25, and the code of the cleanup
job.

- The owner approved the terms of Pro, the limits of a password, and a
  ceiling of 11,000 lines.
- A payment makes each live Plop of its account permanent. The account
  Worker sends no message to Ploplet. So Ploplet applies the plan when the
  owner opens the dashboard, and in the cleanup job before a Plop expires.
- The cleanup job must know that a plan is Free before it deletes a Plop
  of an account. An outage or an open checkout could otherwise delete a
  Plop that was paid. After seven days without an answer, it deletes the
  Plop.
- Only the cleanup job can restore an expired Plop. It is also the job that
  deletes the files, so the two cannot run on the same Plop at one time.
