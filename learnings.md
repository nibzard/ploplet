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
