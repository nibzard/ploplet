# Operations

This page covers the hosted service at `ploplet.xyz`. Use it as a model for your own deployment.

## Production layout

- One Worker, `ploplet`, serves two custom domains:
  - `https://ploplet.xyz` is the app.
  - `https://preview.ploplet.xyz` serves sandboxed previews.
- The D1 database `ploplet` holds the Plop records.
- The R2 bucket `ploplet-files` holds the file bytes.
- The Durable Object `LiveRoom` sends live-reload messages.
- An hourly cron job deletes expired Plops and unused uploads.

The app origin and the preview origin must stay separate. Untrusted HTML runs only on the preview origin, in a frame without `allow-same-origin`.

## Deploy

1. Apply new migrations: `npm run migrate:prod`.
2. Deploy: `npm run deploy`. This builds the assets, runs the type check and the tests, then deploys with `--env production`.

A plain `wrangler deploy` targets `ploplet-dev`, not the live Worker.

## Release the command line

1. Add the previous archive to Git: `git add -f public/ploplet-<old>.tgz`. The Worker serves every archive in `public/`, and `npm run assets` builds only the current one.
2. Change `version` in `cli/package.json` and `package.json`.
3. Add an entry to [CHANGELOG.md](../CHANGELOG.md).
4. Run `npm run deploy`. The site then serves the new archive at `/ploplet.tgz`.
5. From `cli/`, run `npm publish`. npm asks for a one-time password.

Before a release that changes the skill or the prompt, run the [agent evaluation](../notes/release-evaluation-agent-publish.md).

## Handle abuse

Mail to `abuse@ploplet.xyz` goes to the account owner through Cloudflare Email Routing.

To remove a Plop, run:

```sh
npm run takedown -- <link>
```

The link stops working at once. The next cron run deletes the files. The owner cannot update the Plop again.

Each IP address can create a limited number of Plops in an hour. Other abuse handling is manual.

## Examples

The home page examples live in `public/examples/<key>/` and ship as static assets. `npm run assets` copies the PDF.js files into `public/`. The `dev`, `test` and `deploy` scripts run it first.

## Not built yet

- Presigned R2 upload URLs. The Worker receives upload bytes today. The upload `url` can change to a presigned URL with no client change.
- Accounts, creator claims and paid retention.
- Automatic abuse controls.
