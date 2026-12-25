# Operations

This page covers the hosted service at `ploplet.xyz`. Use it as a model for your own deployment.

## Production layout

- One Worker, `ploplet`, serves two custom domains:
  - `https://ploplet.xyz` is the app.
  - `https://preview.ploplet.xyz` serves sandboxed previews.
- The D1 database `ploplet` holds the Plop records.
- The R2 bucket `ploplet-files` holds the file bytes.
- The Durable Object `LiveRoom` sends live-reload messages.
- A cron job runs every 10 minutes. It deletes expired Plops and abandoned uploads in batches until it runs out of work or reaches its 25-second budget. Self-hosters should use **Workers Paid** so the cron job has enough subrequests to clear backlogs (Workers Free caps cron runs at 50 subrequests).
- `plop_versions.committed` holds the commit time of each version. An older version stops serving 5 minutes after a newer one commits. Migration `0005_versions.sql` sets 0 on existing rows, so their older versions stop serving at once.
- `plops.created` caps `extend`. A Plop expires at most `limits.max_days` (30) days after it was created. Migration `0004_extend.sql` dates existing rows to 72 hours before their expiry.

The app origin and the preview origin must stay separate. Untrusted HTML runs only on the preview origin, in a frame without `allow-same-origin`.

## Secrets

The Worker reads one secret, `PLOPLET_SECRET`. It keys the write tokens, the Plop ids, the upload tickets and the rate-limit buckets. Without it, every request gets `503`.

1. Make a value: `openssl rand -hex 32`.
2. Store it: `npx wrangler secret put PLOPLET_SECRET --env production`.

Do not change the secret while a publish can be pending. A pending publish then gets a new id and its uploads go to waste. Existing write tokens keep working, because the database stores only their hashes.

The waitlist reads the optional secret `RESEND_API_KEY`. The key needs permission to send email and to add contacts. Resend must hold the domain of `RESEND_FROM` in `wrangler.toml`. Without the key, the waitlist answers `503`. If Resend refuses a message, it answers `502`.

`wrangler.toml` holds a fixed value for local development and tests only.

## Deploy

1. Apply new migrations: `npm run migrate:prod`.
2. Deploy: `npm run deploy`. It checks that `PLOPLET_SECRET` is set and that npm has the command line version that `/SKILL.md` names. Then it builds the assets, runs the type check and the tests, and deploys with `--env production`.

A plain `wrangler deploy` targets `ploplet-dev`, not the live Worker.

### Rollback

Wrangler keeps the 100 most recent Worker versions. To roll back a bad deploy:

```sh
npx wrangler rollback --env production
```

D1 migrations are forward-only; keep schema changes additive so an older Worker version can run against the newer schema during a rollback.

## Release the command line

`/SKILL.md`, `/http.md` and the MCP tool name an exact version, for example `npx -y ploplet@0.0.6`. So npm must have the version before the Worker that names it goes live.

1. Add the previous archive to Git: `git add -f public/ploplet-<old>.tgz`. The Worker serves every archive in `public/`, and `npm run assets` builds only the current one.
2. Change `version` in `cli/package.json` and `package.json`.
3. Add an entry to [CHANGELOG.md](../CHANGELOG.md).
4. Commit, then push the tag `cli-v<version>`. The [release workflow](../.github/workflows/release.yml) runs the checks and publishes the package with a provenance statement.
5. Run `npm run deploy`. It stops if npm does not have the version yet.

The release workflow uses npm trusted publishing, so the repository holds no npm token. Set it up once on npmjs.com: package `ploplet`, **Settings**, **Trusted publishing**, GitHub Actions, workflow file `release.yml`, and grant the **npm publish** OIDC permission. Then turn off token publishing for the package. Protect the npm, GitHub and Cloudflare accounts with hardware security keys. Each of them can run code on the computers of Ploplet users.

Before a release that changes the skill or the prompt, run the [agent evaluation](../notes/release-evaluation-agent-publish.md).

## Read the metrics

Run `npm run stats`. It uses your Wrangler login and prints:

- Active publishers: daily (DAU), 7 days (WAU) and 30 days (MAU).
- New Plops, updates and views, each with the previous period.
- The new Plops that somebody opened in a browser.
- Weekly retention, the publish channels and the waitlist by plan.
- The paid plan by week: plan selections, reservations, sign-ins, checkouts, paid, renewed and canceled plans, keeps, unlocks, exports and active accounts.
- **Needs a look**: failures by week, and Plops whose payment or data needs a check. Each value except the last one is 0 in a healthy service.
- Refused calls by action and error code, the publish time by channel and size, and the storage by kind of Plop.

The Worker writes the events to the Analytics Engine dataset `ploplet_events` ([src/metrics.ts](../src/metrics.ts)). The account Worker writes to `letware_account_events`. Cloudflare keeps both for three months. The report prints no email address and no link. Know the limits of the numbers:

- A publisher is one network address, also for an account. So an office counts once and a cloud agent can count many times.
- Your own publishes count too.
- An account count is the number of accounts with an event on the dashboard, a keep, an export or a key. A publish does not count there.
- Letware counts sign-ins for all products together when an event names no product.
- The report covers what Ploplet and the account Worker saw. Polar has the exact amounts, refunds and disputes.
- `npm run stats` sends no alert. Run it each week, and each day during the pilot.
- The `cli` channel includes other Node.js clients, because they send the same `User-Agent`.
- A new `PLOPLET_SECRET` changes every code, so all publishers look new.

## Handle abuse

Mail to `abuse@ploplet.xyz` and `hi@ploplet.xyz` goes to the account owner through Cloudflare Email Routing. The Worker sends email from `hi@ploplet.xyz`, so replies arrive there.

To remove a Plop, run:

```sh
npm run takedown -- <link>
```

The link stops working at once. The next cron run deletes the files. The owner cannot update the Plop again. A creator can delete their own Plop with `ploplet delete <link>` or `POST /v1/delete`.

Automatic controls:

- Each address can create 10 Plops and make 60 publish calls in an hour. One IPv6 /64 network counts as one address. The bucket key is an HMAC of the address, so the table holds no address.
- Pending uploads of one Plop are capped at 200 files and 40 MiB. A file that no version uses counts until its ticket expires, 24 hours after the request.
- Each cron run also checks about 1,000 stored files from a random place. It deletes files older than one hour that belong to no Plop and no pending upload.
- Publish refuses programs, installers, shortcuts, disk images and macro documents, for example `.exe`, `.msi`, `.url`, `.dmg` and `.xlsm`. It allows archives such as `.zip`.
- The preview origin refuses a request with a `Referer` from another site, so other pages cannot embed or link files. A page that sends no `Referer` still can. This stops common hotlinking, not a determined attacker.
- The production Worker writes no invocation logs, because request URLs hold Plop links and upload tickets. `console.error` output stays.

Other abuse handling is manual.

## Examples

The three home page examples are regular Plops on `ploplet.xyz`. Their files live in `examples/<key>/`, and [src/examples.ts](../src/examples.ts) holds their links. Their expiry is 2100-01-01, so the cron never deletes them.

To replace an example:

1. Publish the folder with a title: `node cli/ploplet.mjs examples/<key> --title "<title>"`.
2. Keep the new Plop: `npm run keep -- <link>`.
3. Put the new link in `src/examples.ts`, then deploy.
4. Take down the old Plop: `npm run takedown -- <old link>`.

To change the files but keep the link, run `node cli/ploplet.mjs examples/<key> --update <id>` on the computer that published the example. `ploplet list` shows the id. An update keeps the expiry.

## Paid service rollout

Follow the [paid plan](../paid-plan.md). During the waitlist, check confirmed choices with `npm run stats`. The table counts addresses by their latest confirmed plan. Its date records the first confirmation. It cannot measure every plan change.

Keep Resend confirmation active. No Polar credentials are needed for reservations. The operator command `npm run keep` sets a date in 2100 for examples. It provides no account ownership or billing record.

Before accepting payment, test the account binding, mail delivery, Polar sandbox, alerts, export, backup recovery and cleanup during an outage. Verify that rollback preserves permanent rows before enabling claims.

## Not built yet

- Presigned R2 upload URLs. The Worker receives upload bytes today. The upload `url` can change to a presigned URL with no client change.
- Accounts, creator claims and paid retention.
- Automatic abuse controls.
