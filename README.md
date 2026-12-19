# Ploplet

Publish a small file or folder to a live local link. This is the first development slice of the [specification](spec.md).

## Run locally

1. Use Node.js 22.13 or later. Run `npm ci`.
2. Run `npm run dev`. This applies local D1 migrations and starts Wrangler.
3. Open [the app](http://127.0.0.1:8787). The home page and skill also work on forwarded localhost ports. Viewer links on `localhost:8787` redirect to the app. Preview assets stay on `localhost:8787`. Use `127.0.0.1:8787` for API calls.
4. In another terminal run `PLOPLET_URL=http://127.0.0.1:8787 npm run --silent cli -- pitch.md`. Open the printed link.
5. To update the same link, add `--update <id>` to the same command. Run `npm run --silent cli -- list` to see each saved link with its identifier.

For a folder, use `npm run --silent cli -- ./out` with a root `index.html`. The client skips hidden children and `node_modules`. Review the folder first. Every included file is readable with the link. Use only trusted local examples. Add `--dry-run` to list the files and send nothing. The CLI publishes to `https://ploplet.xyz` unless you set `PLOPLET_URL`. It stores credentials by identifier under `~/.ploplet/<host>`, for example `~/.ploplet/ploplet.xyz`. Set `PLOPLET_HOME` to change this directory.

## Command line package

The command line is the npm package `ploplet`. It needs Node.js 22.13 or later and has no dependencies.

- `npx -y ploplet ./report` publishes a file or a folder.
- `npx -y ploplet ./report --dry-run` lists the files and sends nothing.
- `npx -y ploplet ./report --update <id>` adds a version to an existing link.
- `npx -y ploplet list` shows the Plops saved on this computer.

After a publish, the command reads the `.json` file list of the server. It compares each path, size and SHA-256 digest with your files. It prints the link on standard output only when the check passes. A short confirmation and the expiry go to standard error. See the [command line README](cli/README.md).

If npm cannot reach the registry, run `npx -y https://ploplet.xyz/ploplet.tgz ./report`. That address always serves the current version. The versioned archives, such as `/ploplet-0.0.2.tgz`, stay available. You can also run `npm run --silent cli --` from a checkout.

## Agent access

The home page shows one short prompt for an agent: publish with Ploplet, read the skill, upload the files and send the link. The prompt starts with the goal, not with "Read <url>". Send the prompt when the agent is idle. A message that arrives during a tool call can read as injected text.

`/SKILL.md` covers the command line only. Agents without a shell or Node.js follow `/http.md`, which has the HTTP requests, the upload check and the credentials.

Read [the local skill](http://127.0.0.1:8787/SKILL.md). It leads with the command line. Then it gives the HTTP requests: one request for up to 30,720 bytes, and three requests for larger files. The command line checks the stored files by itself. After the HTTP requests, the agent sends `GET` to `verify_url`, which is the viewer link with `.json` added. The response lists each file with `path`, `digest` and `size`. A `truncated` flag in that response refers to the preview text, not to the stored files. Above 100 files or 20 MiB, the skill says to build one self-contained HTML file. It permits several Plops only for files that do not link to each other. The first write token stays valid for all later versions. An update response repeats no token and says so.

The local Worker supports JSON POST requests to `/mcp` for initialization, tool discovery, publishing and status. Keep the write token and random retry key private. Reuse a retry key only for the identical request. Use `.md` or `.json` on a viewer link for machine-readable output.

Before each release, run the [one-instruction evaluation](notes/release-evaluation-agent-publish.md) on each model family. See the results for each client in the evaluation note.

## Verify

Run `npm run build && npm test && npm run lint`. Tests use SQLite and the local Workers runtime. See [manual checks](DOGFOODING.md).

## Production

The `ploplet` Worker serves `https://ploplet.xyz` (app) and `https://preview.ploplet.xyz` (sandboxed previews). Both are Workers custom domains. Production uses the D1 database `ploplet` and the R2 bucket `ploplet-files`. Publishing is open to anyone, with no account.

1. Apply new migrations first: `npm run migrate:prod`.
2. Deploy: `npm run deploy`. It builds, runs the tests and deploys `--env production`.

A plain `wrangler deploy` targets `ploplet-dev`, not the live Worker. Mail to `abuse@ploplet.xyz` forwards to the account owner through Email Routing.

To remove a Plop, run `npm run takedown -- <link>`. The link stops working at once. The hourly cron deletes its files. The owner cannot update it again.

## Limits

A version holds up to 100 files and 20 MiB. One request carries at most 30,720 bytes of inline content. Larger files use staged uploads (see below). It keeps ten versions for up to 72 hours from creation. Reads enforce expiry even if scheduled cleanup has not run. The local database identifier is a placeholder.

Still missing: presigned R2 upload URLs, creator claims, Letware accounts, Polar billing, complete agent authorization, automated abuse controls and launch policies. Abuse handling is manual: an email address, a per-IP creation limit and the takedown command.

## Staged uploads

1. Send `POST /v1/publish` with a private `retry_key`. Describe each large file as `{ "sha256": "<hex>", "size": <bytes> }`.
2. A `202` response has `status: "pending"` and an `uploads` list. Send each file's raw bytes with `PUT` to its `url`, for example `curl -T file <url>`. The server checks the size and the SHA-256 digest.
3. Repeat the first request with the same `retry_key`. The response has `status: "ready"`, the link in `url` and the file check in `verify_url`.

`ploplet ./folder` runs all three steps. The Worker receives the bytes locally. In production the `url` can become a presigned R2 URL with no client change. Upload URLs expire after 24 hours. The hourly cron deletes bytes that no committed version uses. Apply `0003_uploads.sql` first.

## Examples

The three home page examples live in `public/examples/<key>/` and ship as static assets. `npm run assets` copies the PDF.js files into `public/`. The `dev`, `test` and `deploy` scripts run it first.

## Viewer links

New Plops use links such as `https://ploplet.xyz/rayuka-AbCdEfGhIjKlMnOpQrStUw`. Share the complete returned link. The name can repeat. Anyone with the full link can read the files. Use the separate `id` and private write token for updates.

A request that opens a preview file as a page, outside the viewer frame, gets `404` and a short text. The text names the viewer link and the `.json` file list. Inside the frame, a missing file shows a short HTML page.

## Known limits

- A link inside a preview opens only files of the same Plop. Readers cannot open other sites from the preview, because the frame cannot open new windows.
- Every version of a Plop shares one expiry: 72 hours after the first version.

Apply `0002_links.sql` before running the updated Worker. The local `npm run dev` command applies pending migrations. Existing `/p/<id>` links keep working until expiry, including after updates.

## Full-screen preview

Open a viewer link to see the artifact fill the viewport. The Ploplet button opens the file picker, download, sharing and display controls. **Download file** saves the selected file. **Copy link** and **Open in your agent** refer to the whole Plop. **Report abuse** opens a draft in your email app.

- Press `F` for browser full screen where available. Press `H` to hide the controls. Press `Esc` to dismiss the menu or restore the button.
- Shortcuts apply while the viewer has focus. Embedded apps keep their own keyboard events. Use browser Back after hiding the controls on a touch screen.
- Append `?clean=1` for a presentation with no button. Remove the parameter to restore the controls.
- Use the command line for PNG, JPEG, GIF, WebP, AVIF, PDF, MP4 or WebM files. Small bundles go inline. Bundles over 30,720 bytes use staged uploads. Videos play with byte ranges. Click an image to zoom. The local PDF.js reader renders up to 100 pages. Download the original for the complete file.
