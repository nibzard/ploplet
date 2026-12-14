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
