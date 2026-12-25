# Ploplet paid plan

Reviewed on 2026-12-24. **Current stage — Pro is open.** Free and Pro are live. Single Keep is on the waitlist.
The [website](https://ploplet.xyz/#pricing) defines the offer. Keep the
[pricing cards and Markdown response](src/routes.ts), the form and this document
in sync. This specification replaces earlier Ploplet pricing and retention proposals.
The account Worker holds the prices and the billing.

## What people see today

Keep all three cards visible. Show the full benefits even when only reservations
are available. Keep the viewer invitation linked to pricing. Label availability
clearly on the web and in agent responses.

| Offer | Price in US dollars | What the website promises |
| --- | --- | --- |
| Free | $0 | Unlimited unlisted Plops without an account. Each lasts 72 hours. Extend up to 30 days from creation. Up to 20 MiB and 100 files. Live reload, remix with an agent and link cards. |
| Pro · Infinite Plops | $59/year first ($4.92/month, save 45%) or $9/month | Unlimited permanent Plops under fair use, password protection, 100 MiB and 50 versions per Plop, updates from any machine or continuous integration runner, one-click full export at any time, including after cancellation. |
| Single Keep | $2 once | Upgrade one Plop by link. Keep it permanently with up to 100 MiB and an optional password. No subscription. Keep this on the waitlist after Pro opens. |

MiB means mebibytes. Permanent means for the operating life of Ploplet, subject
to fair use and the abuse policy. Give advance notice and a full export window
before closure. A creator can always delete their content. Never silently expire
a permanent Plop. Use generated links only. Never offer custom link names.

## Release sequence

1. **Waitlist now.** Keep anonymous publishing unchanged. Collect
   `pro_annual`, `pro_monthly` and `single_keep` separately. Confirm by email
   before counting a reservation. No card, account, purchase or automatic conversion.
   Preserve the $59 founding rate. Invite confirmed users personally.
2. **Check demand.** Review confirmed choices with `npm run stats`. Ask interested
   creators what they need to keep and why. The earlier research suggests reviewing
   after 5–10 confirmations or 1–2 people ready to pay. Count Pro interest separately.
   This is a review point. The operator decides whether to proceed.
3. **Pro pilot.** First prove the core journey in a test environment. Publish,
   keep the same link, find it on another device, update, export and cancel.
   The minimum paid pilot includes durable links, the dashboard, paid limits,
   portable updates, export, billing, email and operational monitoring.
   If password protection is pending, invite only users who explicitly accept
   that unlisted links remain readable by anyone with the link. Show the missing
   benefit before checkout. Keep everyone else on the waitlist.
4. **Open Pro** when every advertised Pro benefit works, including passwords.
   Switch only Pro to checkout. Keep Single Keep visible as a reservation.
   Review support requests, repeat use, failures and storage cost before adding features.

## Creator and agent journey

- Let an agent publish without signing in. Keep its existing public result.
  Keep creator credentials in private client storage. If the client cannot store
  them, explain the recovery limit before publishing. Never put secrets in chat.
- On **Keep**, use the saved write token to request a short-lived, single-use
  claim. This also supports existing anonymous links. The public viewer can
  explain how to return to the publishing client. A viewer link proves no ownership.
- Sign in by email. Show the destination account, Plop, expiry and price.
  Check eligibility before checkout. Hold the item through a bounded checkout
  attempt so cleanup cannot race payment. If payment succeeds but saving fails,
  preserve the item, retry and alert support. Show a recovery action.
- Confirm ownership atomically for one active, unclaimed item. Make retries safe.
  Reject competing claims. Replace anonymous credentials with scoped access.
  Preserve the link and versions. Save subsequent authenticated Pro publications
  automatically. Never associate anonymous work by network address or email.
- Give the command-line interface (CLI) a browser sign-in and sign-out path.
  Support revocable grants for unattended updates to selected Plops. Keep
  account credentials out of previews, model output and build logs.
- Keep the four Model Context Protocol (MCP) tools for publish, status, extend
  and delete. Use existing credentials and server responses. Return the effective
  limits, retention state and next action without inventing a permanent expiry date.
  Keep billing and account management in the browser. Update the skill, CLI help,
  discovery, OpenAPI and direct upload instructions together.

## Dashboard

Show each signed-in customer all Plops they own across devices and agents.
Use one list, most recently updated first. Page through the full list.
Show title, link, last update, version count, size, retention and lock state.
Offer **Open**, **Copy link**, **Download** and **Delete** with confirmation.
Add **Set or change password** when available. Show how to claim an existing
Plop in the empty state. Distinguish an empty list from a failed load.

Show the plan, next charge or end date, **Manage subscription**, **Cancel**,
**Export all** and **Sign out**. Enforce ownership on every request.
No client directories, recipient tracking, folders or separate workspaces.

## Free data export

Every creator can export their retained data at any time, free of charge.
Never require a subscription, upgrade, cancellation or support request.
Keep export available after a failed payment or cancellation and at storage limits.

- **Export all** downloads every Plop the account owns, including locked Plops
  and all retained versions. Include account details and plan history in a
  machine-readable file. Keep the archive usable offline.
- **Download** exports one Plop with all retained versions. Anonymous creators
  can use their private write token before expiry without creating an account.
  A public link alone never grants access to the creator archive.
- Show the expiry date for temporary content. Export does not extend retention
  or recover data already deleted.

## Code and infrastructure

| Area | Work to complete |
| --- | --- |
| Waitlist | Keep [Resend confirmation](src/handlers/waitlist.ts) separate from sign-in. The [table](migrations/0006_waitlist.sql) stores the latest confirmed choice per address. Preserve founding eligibility before changing the form. A plan change must not erase a promised rate. |
| Letware | Provision the [account Worker](../letware/architecture.md) with its own D1 database, verified email sender, local test inbox and authenticated service binding. Store identity, sessions, grants, billing and delivery retries there. Follow the [shared sign-in contract](../letware/spec.md). Keep the Ploplet dashboard and content in Ploplet. |
| Ownership | Add a numbered, additive migration to extend `plops` with owner, retention state and update time. Index owner and update time. Keep existing rows anonymous and preserve operator keeps. Use existing version manifests for file accounting. Stay within five Ploplet tables. |
| Publishing | Update [limits](src/core/ax.ts), [publish and cleanup](src/handlers/publish.ts), clients and upload checks together. Keep the 30,720-byte inline path. The current 40 MiB staging cap blocks a 100 MiB upload. Check actual bytes and limits at preparation and commit. Test the deployed request size and stream large transfers. |
| Versions | Keep ten Free versions. Retain up to 50 Pro versions. Count retained versions independently of the increasing version number. At capacity, offer export and explicit removal of an old version. Preserve files referenced by other versions. Never discard history silently. |
| Retention | Separate permanent items from temporary expiry in reads, extension, status and the existing cleanup job. Recheck eligibility before deleting R2 objects. Fence claims against cleanup. Pause destructive work when billing state is uncertain. Keep anonymous publishing available during account outages. |
| Export | Stream an owner-only archive of every retained version with original paths and a manifest of links, versions and timestamps. Exclude credentials. Start with one action. Support retry and test a large account. The existing CLI `export` prints a write token. Preserve its behavior and label it clearly. |
| Protection | Store a salted password hash. Rate-limit unlock attempts. Use short-lived access scoped to the Plop. Revoke on password changes. Check the viewer, preview origin, raw files, downloads, old versions, Markdown, JSON, link cards and live connections. Use generic cards and prevent shared caching. Never pass an account cookie into the preview. |
| Deployment | Configure separate test and live bindings in `wrangler.toml` and the account project. Keep provider credentials in Worker secrets. Verify sender domains, callback addresses, webhook delivery and recovery from backup. Deploy compatible readers and cleanup guards before writing permanent rows. Only roll back to versions that preserve those rows. |

### Payment and cancellation

Use two Polar prices for Pro. Resolve the price on the server. Use hosted checkout
and the customer portal for payment details, receipts and cancellation. Show
currency, renewal date, amount and included features before payment. Prevent
duplicate subscriptions. Keep a direct cancellation action without a retention flow.

Bind checkout to the immutable account identifier. Verify signed notifications,
deduplicate deliveries and fetch current coverage. Show **Payment pending** until
confirmed. Retry failures and reconcile missed events daily in Letware. Never
grant access from the browser redirect. Keep an audit record of each transition.

**Proposed cancellation rule, pending approval before charging.** Keep existing
permanent links live and preserve their passwords. End new permanent saves and
paid updates at the end of confirmed coverage. Retain export, deletion and lock
management. Restore paid actions on renewal. Keep Free publishing available.
Do not treat a timeout as cancellation. Review refunds and disputes manually
during the pilot. Explain the effect on links before checkout and cancellation.

### Transactional email

| Trigger | Sender and action |
| --- | --- |
| Reservation | Ploplet via Resend sends confirmation. Show success only after confirmation. |
| Sign-in | Letware sends a short-lived link. Require an explicit confirmation by POST. |
| Purchase and renewal | Polar sends receipts. Ploplet confirms the first saved link through the dashboard. |
| Upcoming annual charge or failed payment | Verify provider notices in testing. Letware sends any missing notice with the date and portal action. |
| Cancellation or restored access | Confirm the effective date, link behavior and export path. Assign one sender per event. |
| Service closure | Notify affected owners in advance with an export deadline and support contact. |

Use an event identifier to prevent duplicate mail. Retry temporary failures,
stop on permanent bounces and alert on persistent delivery errors. Never send
passwords or creator tokens in receipts. Keep waitlist mail separate from account notices.

## Instrumentation from day one

Extend [metrics](src/metrics.ts) and [operator reports](scripts/stats.mjs).
Use the existing Workers Analytics Engine dataset for aggregate usage. Keep
operational logs and durable billing records separate. Customer analytics can wait.

| Stage | Record attempts, outcomes and failures |
| --- | --- |
| Waitlist | Pricing entry point, plan selection, submission, mail delivery, confirmation and invitation acceptance |
| Publish | Channel, create, update, extend, delete, upload size range, version count, verification, quota rejection and latency |
| Account | Sign-in, claim, dashboard load, grant issue or revocation and rejected access |
| Payment | Checkout, confirmation delay, duplicate notification, renewal, failure, cancellation, refund and reconciliation |
| Retention | Permanent save, unlock result, export, cleanup, storage growth, orphaned files and delivery retries |

Record timestamp, event, channel, plan, outcome, stable error code, duration and
a random request identifier where applicable. Use separate keyed pseudonyms for
account and Plop when needed. Never log email addresses, raw network addresses,
links, file names, content, passwords, tokens or provider payloads. Redact errors
before logging. Restrict operator access. Document retention and update privacy
and terms before collection changes. Metrics failures must not block publishing.

Report weekly confirmed interest by plan, paid conversions, first successful keeps,
repeat publishing by channel, cancellations, storage per account and failed exports.
Count unique accounts separately from anonymous network estimates. Alert on
payment without access, reconciliation backlog, mail failures, failed cleanup
and unexpected deletion. Test alerts with controlled failures before opening Pro.

## Decisions and release checks

Before payment, approve the cancellation rule and the fair-use policy. The site
sets no fixed account quota. Measure costs before choosing intervention thresholds.
Clarify whether 100 MiB covers each snapshot or all retained versions together.
The proposed interpretation is one snapshot, with 100 files unchanged. Publish
the decision and test the exact boundary and one byte over it.

- Verify all three reservation choices, duplicate confirmations, delivery failures
  and no charge. Verify the founding price during the move to checkout.
- Test simultaneous claims, near-expiry checkout, wrong accounts, credential
  revocation, dashboard pagination and publication from a second machine.
- Verify free export before purchase, during Pro, at capacity, after payment
  failure and after cancellation. Test anonymous export before expiry. Compare
  the archive with original files and account records. Reject another account
  and public links. Check that the archive contains no credentials.
- Test 50 versions, shared file deletion, archive restoration and anonymous
  expiry alongside permanent items. Run cleanup during a simulated account outage.
- In Polar sandbox test both prices, repeated and missing events, failed renewal,
  cancellation and renewal after a lapse. Check access, email and operator records.
- Before public Pro, test every protected representation before and after unlock,
  password rotation and logout. Check caches and active connections.
- Inspect logs for secrets and verify that failed instrumentation leaves publishing usable.

## Later, only with evidence

Keep Single Keep on the waitlist until demand justifies one-time purchase handling.
Require creator proof for a link upgrade. Defer customer analytics, version
restoration controls, team features and bundles. Consider custom domains or
subdomains as a team or agency upsell only after requests. Record the request,
affected workflow and observed use before extending scope.
