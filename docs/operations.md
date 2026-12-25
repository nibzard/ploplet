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

- The Letware account Worker signs in accounts and reads payments from Polar. Ploplet calls it through the service binding `ACCOUNT`. Its code and its `account/spec.md` are in the `letware` repository.
- `plops.permanent` is 1 for a Plop without an expiry. `plops.expires` then has no meaning. Migration `0008_ownership.sql` adds this column, the owner, the password and the claim.

The app origin and the preview origin must stay separate. Untrusted HTML runs only on the preview origin, in a frame without `allow-same-origin`.

## Secrets

The Worker needs two secrets, `PLOPLET_SECRET` and `ACCOUNT_TOKEN`. `PLOPLET_SECRET` keys the write tokens, the update keys, the unlock passes, the Plop ids, the upload tickets, the codes in the metrics and the rate-limit buckets. Without it, every request gets `503`.

1. Make a value: `openssl rand -hex 32`.
2. Store it: `npx wrangler secret put PLOPLET_SECRET --env production`.

Do not change the secret while a publish can be pending. A pending publish then gets a new id and its uploads go to waste. Existing write tokens keep working, because the database stores only their hashes. Each update key, open unlock and signed waitlist link stops working. An owner can then make a new update key on the dashboard.

`ACCOUNT_TOKEN` names Ploplet in its calls to the account Worker. It has the same value as the secret `PRODUCT_TOKEN_PLOPLET` there. Without a correct value, accounts are not available, and anonymous publishing continues.

The waitlist reads the optional secret `RESEND_API_KEY`. The key needs permission to send email and to add contacts. Resend must hold the domain of `RESEND_FROM` in `wrangler.toml`. Without the key, the waitlist answers `503`. If Resend refuses a message, it answers `502`.

`wrangler.toml` holds a fixed value for local development and tests only.

## Deploy

1. Deploy the account Worker first, if it changed. The binding `ACCOUNT` must have a target, or the deploy of Ploplet fails.
2. Apply new migrations: `npm run migrate:prod`. A Worker with accounts needs migration `0008_ownership.sql` before its deploy. The previous Worker can run with it.
3. Deploy: `npm run deploy`. It checks that both secrets are set and that npm has the command line version that `/SKILL.md` names. Then it builds the assets, runs the type check and the tests, and deploys with `--env production`.

A plain `wrangler deploy` targets `ploplet-dev`, not the live Worker.

### Rollback

Wrangler keeps the 100 most recent Worker versions. To roll back a bad deploy:

```sh
npx wrangler rollback --env production
```

D1 migrations are forward-only; keep schema changes additive so an older Worker version can run against the newer schema during a rollback.

**Do not roll back to a version before accounts after the first permanent Plop exists.** The cron job of such a version knows only `plops.expires`, and it deletes permanent Plops with their files. Before a rollback, count them:

```sh
npx wrangler d1 execute DB --env production --remote --command "SELECT COUNT(*) FROM plops WHERE permanent=1 OR hold IS NOT NULL"
```

If the count is not 0, deploy a corrected version in place of the rollback. If you must roll back, first give these rows a late expiry with the same command: `UPDATE plops SET expires=4070908800000 WHERE permanent=1 OR hold IS NOT NULL`. The older version then keeps them, but it shows a date in 2099 and no password page. **Do not do this when a Plop has a password**: the older version shows its files to anyone with the link.

### Recovery from a backup

D1 keeps a history of the database (Time Travel). R2 keeps no copy of a deleted file. So a restored row can name a file that is gone.

1. Stop the cron job: remove the `crons` entry of the production environment, then deploy.
2. Find the time before the damage: `npx wrangler d1 time-travel info ploplet --env production --timestamp <time>`.
3. Restore the database: `npx wrangler d1 time-travel restore ploplet --env production --timestamp <time>`. This replaces the whole database.
4. Open several permanent Plops and export one of them. An export stops with an error when a file is gone.
5. Put the `crons` entry back, then deploy.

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

Follow the [paid plan](../paid-plan.md). The code of the paid plan is complete, and paid checkout is closed. It opens when the account Worker has a Polar token and a product identifier for each price. During the waitlist, check confirmed choices with `npm run stats`. The table counts addresses by their latest confirmed plan. Its date records the first confirmation. It cannot measure every plan change.

Keep Resend confirmation active. No Polar credentials are needed for reservations. The operator command `npm run keep` sets a date in 2100 for examples. It provides no account ownership or billing record.

### Prepare the pilot

1. Use the Cloudflare **Workers Paid** plan. One check of a password takes about 76 ms of processor time, and Workers Free allows 10 ms. A large export reads thousands of files in one request.
2. Follow "Operations" in the `account/spec.md` file of the `letware` repository: database, secrets, sender domains, Polar products and webhook.
3. Deploy the account Worker, then Ploplet. Sign in, and look at the dashboard. Without Polar products, the dashboard sells nothing.
4. Run the paid flow against the Polar sandbox: both prices, a repeated and a lost webhook, a failed renewal, a cancellation and a renewal after a lapse.
5. Publish one file of 100 MiB to the deployed Worker with a Pro account. Cloudflare documents a limit of 100 MB for one request on the Free and Pro plans of a domain, and 100 MiB is 104.9 MB. If the upload gets `413`, a version can still hold 100 MiB, but in smaller files.
6. Follow "Recovery from a backup" one time with a test database.

### During the pilot

- Run `npm run stats` each day. Look at **Needs a look** first.
- A payment without access shows as "Keep failed after payment" or "Payments open for 27 hours". The cron job tries again every 10 minutes. The Plop stays live until that ends.
- When the account Worker does not answer, anonymous publishing continues. An update of a permanent Plop gets `503`, and no cleanup deletes a Plop that waits for a payment.
- A payment makes each Plop of its account permanent. This occurs at the next look at the dashboard, or in the cron job in the last 20 minutes before a Plop expires. An expired Plop of an account stays hidden in storage until the account Worker answers, for seven days at most.
- The 100 MiB limit is for one version. A Plop with 50 versions can hold 5,000 MiB. "Largest account in MiB" shows when to look at fair use.
- To answer a request to close an account, export its Plops for the owner, delete them on the dashboard, then remove the account in the account Worker by hand. No command does this now.
- A pass for a Plop with a password is part of the address of its files. The Worker writes no invocation logs, and a new log rule must not store addresses.

To open Pro for everyone, merge the branch `open-pro`. It changes the price list, the footer and the questions from the waitlist to the checkout. Single Keep stays on the waitlist.

## Not built yet

- Presigned R2 upload URLs. The Worker receives upload bytes today. The upload `url` can change to a presigned URL with no client change.
- One command that closes an account and deletes its Plops.
- Payment for Single Keep.
- An alert that arrives without a run of `npm run stats`.
- Automatic abuse controls.
