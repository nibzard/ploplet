# Security review

Research date: 2026-12-20. Method: I read the source at commit `0bc8c90`
(`src/`, `cli/`, `migrations/`, `wrangler.toml`, CI). I did not run an
exploit against a live server. Line numbers refer to that commit.

## Verified findings

### High

1. **The write token and the Plop id come from the client's `retry_key`.**
   `src/handlers/publish.ts:101-103` sets the token to
   `"plp_w_" + sha256("write:" + key)` and the id to a hash of the key. The
   server checks only the format of the key (`/^[a-zA-Z0-9_-]{32,128}$/`).
   A person who knows or guesses the key can compute the id and the token.
   `ploplet_status` then gives the version, and an update response gives
   the link. The result is full read and write access. Agents over HTTP or
   MCP choose the key themselves. Language models often reuse well-known
   UUIDs, for example `123e4567-e89b-12d3-a456-426614174000`. A second
   client that sends the same key and the same public manifest also gets
   the token back through the replay path. The `202` response repeats the
   key, so the key is as sensitive as the token.

2. **Storage has no limit after one create.** Updates are not rate limited
   (`publish.ts:130`). A pending update with a new `retry_key` makes upload
   tickets for up to 20 MiB and uses no version number. An attacker can
   repeat this many times. The cron job deletes only 20 expired Plops and
   50 upload rows each hour (`src/index.ts:46,61`). Above about 480 new
   Plops a day, the backlog grows. Then the bytes stay in R2 after the
   72-hour lifetime that the site promises.

3. **User content runs under the main domain.** The viewer shows untrusted
   HTML at `ploplet.xyz/<link>`, and `preview.ploplet.xyz` is a subdomain.
   `?download=1` serves any file to any client (`src/handlers/view.ts:110`).
   Images and video also serve to any site that embeds them. Phishing pages
   and malware downloads can put the whole domain on Google Safe Browsing
   block lists. The sandbox stops form posts and `fetch`, but WebRTC is not
   covered by CSP in Chromium, so a page can still send data out. Abuse
   handling is manual (`docs/operations.md`).

### Medium

4. A creator cannot delete a Plop. A new version does not hide the old one:
   `/v/<slug>/<n>/<path>?download=1` serves each earlier version until
   expiry (`src/routes.ts:89`).
5. Every agent runs `npx -y ploplet` with no version pin, and reads its
   instructions from `/SKILL.md`. A compromise of the npm, Cloudflare or
   GitHub account gives code execution on the machines of all users.
6. The rate limit counts each IP address alone. One IPv6 /64 network gives
   an attacker many addresses. The bucket key is `sha256(ip + hour)` with
   no secret, so the stored hashes can be reversed for IPv4.
7. Observability is on. Request URLs hold links and upload tickets, so
   logs give read access to every Plop and outlive the 72 hours.

### Low

8. The command line publishes every file that does not start with a dot,
   for example `secrets.json` or `key.pem`.
9. The MCP tool returns `write_token` and `retry_key` into the model
   context. `/http.md` tells agents to keep both out of chat.
10. The `.md` view has no `X-Content-Type-Options` and no CSP. The app does
    not send HSTS. File paths allow bidirectional control characters
    (`\p{Cf}`), which can disguise a download name.
11. `media()` uses `String.fromCharCode(...bytes)`. In Node.js 24 this fails
    above about 125 KB, so a large image or PDF opened in the frame can
    return 500. The Workers limit is not measured.

## Controls that work

- Separate preview origin, frame without `allow-same-origin`, strict CSP
  with no `connect-src`, and `frame-ancestors` on every frame response.
- Nonce-based CSP and `frame-ancestors 'none'` on app pages.
- Hashed tokens at rest and a timing-safe compare.
- Uploads checked against size and SHA-256, under a separate R2 prefix for
  each Plop, so one Plop cannot learn what another Plop stores.
- Links with 73.5 bits of randomness, `no-referrer`, and `robots.txt`.
  Change of 2026-12-22: the rules keep out search engines and the crawlers
  that train models only. A link preview or an AI agent can read a link
  that a person shared. Change of 2026-12-26: the rules are open by default
  and name the crawlers that stay out. Each Plop also sends `noindex`. See
  [social-cards.md](social-cards.md).
- The command line refuses symbolic links, saves credentials with mode
  `0600`, and sends a token only to the server that made the Plop.

## Open questions

- Does the Workers runtime have the same spread-argument limit as Node.js?
- Do Workers Logs record the full request URL for each invocation, and for
  how long?
- Does Cloudflare CSAM scanning cover R2 objects served with `no-store`?

## Fix status (2026-12-20)

The owner chose to keep user content on `ploplet.xyz` (finding 3, domain
part). All other fixes are in the working tree, with tests in
`test/security.workers.test.ts` and `test/cli.node.test.ts`.

- Finding 1: the token, id and upload ticket use HMAC with
  `PLOPLET_SECRET`. A replay returns the token within 15 minutes only.
  `ploplet_status` needs the token. The `202` answer repeats only a key
  that the server made.
- Finding 2: 60 publish calls an hour for each address, a 40 MiB and
  200-file cap on pending uploads for each Plop, and a cleanup job that
  runs every 10 minutes in batches.
- Finding 3, partly: publish refuses programs, installers, disk images
  and macro documents. The preview origin refuses a foreign `Referer`.
- Finding 4: `POST /v1/delete` and `ploplet delete`. Older versions stop
  serving 5 minutes after a newer one commits.
- Finding 5: agent documents pin the package version. A release
  workflow publishes with provenance. Account hardware keys are a
  manual step for the owner.
- Findings 6 to 11: see `CHANGELOG.md`, section Security.

### Correction to the proposal

`Cross-Origin-Resource-Policy: same-origin` cannot stop hotlinking here.
A sandboxed frame without `allow-same-origin` has an opaque origin, so
the browser treats each request from it as cross-origin. The policy
would block every image in user HTML. The `Referer` check is the
fallback. A page with `referrerpolicy="no-referrer"` still gets past it.

### New since the review

Commit `43931df` added `extend`, which keeps a Plop up to 30 days. The
storage caps above matter more with that limit.

### Verified in a browser

Headless Chrome on a local `wrangler dev` showed a 720 KB PNG and a
200 KB PDF in the viewer. After `ploplet delete`, the open viewer
reloaded to the 404 page.

## Second review and fixes (2026-12-23)

Method: I read the source at commit `7abb235` and ran the attacks marked
"reproduced" on a local copy. All fixes are in the working tree, with tests
in `test/security.workers.test.ts`, `test/markdown.node.test.ts` and
`test/discovery.workers.test.ts`.

| Finding | Evidence | Fix |
| --- | --- | --- |
| An upload that ends after a delete leaves bytes in R2 | Reproduced | Check for a row after the write. The cron job deletes files with no owner. |
| 200 KB of `[` in Markdown takes 14.7 s | Reproduced in Node.js | Linear patterns, a quote limit, and plain text above 1 MiB |
| Stalled uploads and large text views fill memory | From the code | Stream the bytes |
| `/og.png` renders for each request and frees no memory | Reproduced | Keep one render, and call `free()` |
| `evil.exe.` and shortcuts pass the file type check | Reproduced | Remove final dots and spaces, and extend the list |
| A commit resets the pending upload cap | Reproduced | Keep the rows of unused files |
| The waitlist takes the address of any person | From the code | Confirm by email |
| Dependency scripts run with the npm identity | From the code | Separate publish job, pinned actions |
| `/SKILL.md` names fixed `/tmp` directories | From the code | `mktemp -d` |

Archives such as `.zip` stay allowed. An existing test records that choice.

### Sources

- [Create contact](https://resend.com/docs/api-reference/contacts/create-contact)
  in the Resend documentation, read on 2026-12-23.

### Verified in production on 2026-12-23

- The Worker sends email from `ploplet.xyz` with its own key.
- A confirmed address goes to D1 and to the Resend segment. Resend also adds
  a contact that existed before to the segment.

- `ploplet.xyz` has a DMARC record with the policy `p=none`.

### Accepted risk

- The confirm page works without a button. A mail scanner that runs scripts
  can confirm an address that its owner did not. A scanner that only fetches
  the link cannot, because the token is in the fragment.
