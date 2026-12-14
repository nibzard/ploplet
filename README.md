# Ploplet

Publish a small file or folder to a live local link. This is the first development slice of the [specification](spec.md).

## Run locally

1. Use Node.js 22.13 or later. Run `npm ci`.
2. Run `npm run dev`. This applies local D1 migrations and starts Wrangler.
3. Open [the app](http://127.0.0.1:8787). The home page and skill also work on forwarded localhost ports. Viewer links on `localhost:8787` redirect to the app. Preview assets stay on `localhost:8787`. Use `127.0.0.1:8787` for API calls.
4. In another terminal run `npm run --silent cli -- pitch.md`. Open the printed link.
5. To update the same link, run `npm run --silent cli -- pitch.md <id>`. Use the final path segment of the link as the identifier.

For a folder, use `npm run --silent cli -- ./out` with a root `index.html`. The client skips hidden children and `node_modules`. Review the folder first. Every included file is readable with the link. Use only trusted local examples. The client stores credentials by identifier under `~/.ploplet/local`. Set `PLOPLET_HOME` to change this directory.

## Agent access

Read [the local skill](http://127.0.0.1:8787/SKILL.md) for a one-request example. The local Worker supports JSON POST requests to `/mcp` for initialization, tool discovery, publishing and status. Keep the write token and random retry key private. Reuse a retry key only for the identical request. Use `.md` or `.json` on a viewer link for machine-readable output.

## Verify

Run `npm run build && npm test && npm run lint`. Tests use SQLite and the local Workers runtime. See [manual checks](DOGFOODING.md).

## Local scope

Links work only on this computer. A version holds up to 100 files and 20 MiB. One request carries at most 30,720 bytes of inline content. Larger files use staged uploads (see below). It keeps ten versions for up to 72 hours from creation. Reads enforce expiry even if scheduled cleanup has not run. The local database identifier is a placeholder.

Before public deployment, move staged uploads to presigned R2 URLs, and implement creator claims, Letware accounts, Polar billing, complete agent authorization, abuse controls and launch policies. Provision separate production origins and storage. The current development configuration is local only.

## Staged uploads

1. Send `POST /v1/publish` with a private `retry_key`. Describe each large file as `{ "sha256": "<hex>", "size": <bytes> }`.
2. A `202` response has `status: "pending"` and an `uploads` list. Send each file's raw bytes with `PUT` to its `url`, for example `curl -T file <url>`. The server checks the size and the SHA-256 digest.
3. Repeat the first request with the same `retry_key`. The response has `status: "ready"` and the link.

`ploplet ./folder` runs all three steps. The Worker receives the bytes locally. In production the `url` can become a presigned R2 URL with no client change. Upload URLs expire after 24 hours. The hourly cron deletes bytes that no committed version uses. Apply `0003_uploads.sql` first.

## Examples

The three home page examples live in `public/examples/<key>/` and ship as static assets. `npm run assets` copies the PDF.js files into `public/`. The `dev`, `test` and `deploy` scripts run it first.

## Viewer links

New Plops use links such as `https://ploplet.xyz/rayuka-AbCdEfGhIjKlMnOpQrStUw`. Share the complete returned link. The name can repeat. Anyone with the full link can read the files. Use the separate `id` and private write token for updates.

Apply `0002_links.sql` before running the updated Worker. The local `npm run dev` command applies pending migrations. Existing `/p/<id>` links keep working until expiry, including after updates.

## Full-screen preview

Open a viewer link to see the artifact fill the viewport. The Ploplet button opens the file picker, download, sharing and display controls. **Download file** saves the selected file. **Copy link** and **Open in your agent** refer to the whole Plop. **Report abuse** opens a draft in your email app.

- Press `F` for browser full screen where available. Press `H` to hide the controls. Press `Esc` to dismiss the menu or restore the button.
- Shortcuts apply while the viewer has focus. Embedded apps keep their own keyboard events. Use browser Back after hiding the controls on a touch screen.
- Append `?clean=1` for a presentation with no button. Remove the parameter to restore the controls.
- Use the command line for PNG, JPEG, GIF, WebP, AVIF, PDF, MP4 or WebM files. Small bundles go inline. Bundles over 30,720 bytes use staged uploads. Videos play with byte ranges. Click an image to zoom. The local PDF.js reader renders up to 100 pages. Download the original for the complete file.
