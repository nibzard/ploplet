# Ploplet manual checks

## 2026-12-14

- Applied the first local D1 migration. Published HTML and CSS from a folder through the command line. Verified that standard output contained only the viewer link.
- Opened a WebSocket and updated the folder. Received version 2 at the same link.
- Opened the viewer in headless Chrome. Updated to version 3 with a relative stylesheet and script. The open page changed to version 3 and displayed the script-generated heading. All three asset requests used the version 3 path.
- Chrome required the container launch option `--no-sandbox` for this local fixture. The preview iframe retained its own HTML sandbox. No public deployment or external account services were tested.

- Reproduced the 404 at Wrangler's localhost root and skill link. Verified that both and an existing viewer link now redirect to the app and return 200. Preview assets remain on the separate origin.
- Reproduced 404 with Host localhost:51767. After the routing change, Chrome displayed both the home page and skill through a temporary local forward from 51767 to 8787 without redirects.

## 2026-12-14 full-screen viewer

- Checked a legacy link and a new short link. Chrome reported frame dimensions equal to the viewport at 1280 × 577 and 375 × 667.
- Verified full screen, hiding and restoring controls, direct clean mode, file switching, a live version swap, CSV sorting and JSON disclosure controls.
- Rendered a one-page PDF and an image locally. The downloaded PNG matched the source bytes. Chrome acknowledged the clipboard write but denied readback.

## 2026-12-14 homepage and examples

- Checked the homepage at 1366 × 800 and 390 × 844. Opened the report from the phone illustration. Checked the document through localhost, the sortable table and the unavailable link page.
- Verified that Chromium hides Share without native support. A simulated share received the full Nuroka link. The operating system share sheet remains untested.

## 2026-12-14 staged uploads and new examples

- Published the 3.2 MB Qwen4 folder (HTML, three PNG, one JPEG poster, one 2.7 MB MP4) with `node cli/ploplet.mjs`. The CLI uploaded six files and printed a live link. Images, the poster and the video frame rendered inside the sandboxed frame.
- Checked the three static examples in the viewer: the systems-thinking primer, the Qwen4 report and the two-page market model. The model's link to `report.html` resolves.
- The browser test tool cannot reach inside the sandboxed frame. Scroll with the keyboard after clicking the frame to check embedded media.
- Video playback past the first frame and seeking are untested in a real browser. The Workers test covers `206` range responses.

## 2026-12-19

- A publish of `pitch.md` printed a credential path and an update command
  inside the npm cache. The link was hard to find. With 0.0.2, a local
  publish and update kept the same link and expiry. Each showed one
  confirmation line, a blank line and the link. The list showed the
  update command and the saved identifier.

## 2026-12-24 fuzzing

The fuzzing of the Worker is in `notes/fuzzing-2026-12-24.md`. The checks here were manual, in Chrome, against the local dev server.

- Opened `/markdown-viewer` with 86 hostile files. There was no page error and no console output.
- Sent 24 damaged server answers to the drop page, and loaded the page with a corrupt saved state. There was no page error. Some damaged answers show the text of a `TypeError`, for example `n.uploads is not iterable`.
- Published from the drop page with the names `constructor.md`, `%25#?.md`, `dir/name with spaces & <tags> "q' '.md`, `.md` and `A.MD`. The page sent `%25#?.md` as `-25--.md`: it removes `%`, and it changes `#` and `?` to `-`. After the limit of 10 publishes per hour, the page shows `No link. Creation limit reached. Try again next hour.` Delete removed the link, and the page forgot the saved record.
- Opened a second file on the drop page during an upload. The page deleted the first upload and showed `Only you see this file. It is not uploaded.`
- Published a Plop with a hostile title and files with hostile names, among them `constructor`, `toString`, `__proto__` and `hasOwnProperty`. Opened each file, and used the keyboard, clean mode and the theme control. Live reload showed versions 2 to 7. There was no page error and no console output.
- Deleted a Plop while a viewer tab was open on it. The tab showed the 404 page `Link unavailable`.
- Opened 17 site pages with odd addresses, for example a query with script tags and a hash with an image handler. There was no page error and no console output. `/pricing` shows the 404 page.
- Sent 10 requests with a broken body to the local dev server: an upload with missing bytes, a publish with half of the JSON, a chunk with an invalid size, and so on. The server continued each time. An upload ticket still worked after the requests. The log of the dev server shows an error for each body that stops early.

## 2026-12-24 account Worker and credentials

- Ran the account Worker (`npm run dev`, port 8789) and Ploplet (port 8787) from their worktrees. `GET /login` sent the browser to the sign-in page of the account Worker. The dev registry linked the two local Workers.
- Signed in with a test address. The local mail message was a file in `.wrangler/tmp/email` of the account project. The confirmation form, the callback of Ploplet and its session cookie worked. Ploplet then sent the browser to `/dashboard`, which did not exist at that point.
- Sent a publish with an unknown agent credential. Ploplet answered `404` in 41 ms, so the binding reached the real account Worker.
- Not run: a paid plan in the local account Worker, Polar, and the live deployment.

## 2026-12-24 claims

- Published an anonymous Plop on the local Ploplet Worker (port 8787).
  `POST /v1/claim` with the write token gave a claim link.
- Without a session, the claim link sent the browser to `/login`, then to
  the sign-in page of the account Worker. The mail link, its confirmation
  form and the callback of Ploplet worked. Ploplet then showed the claim
  page: the title, the expiry and the sign-out button.
- The local account Worker has no prices. A POST of the claim form gave
  the page "The payment did not start." with status `503`. The link worked
  again, and the viewer still answered `200`.
- Not run: a checkout at Polar, a paid plan in a browser, and the live
  deployment.

## 2026-12-24 export

- Published an anonymous Plop on the local Ploplet Worker (port 8787) with
  `curl`. `POST /v1/export` with the write token gave an archive of 1,225
  bytes in 30 ms. `unzip -t` found no error. The archive held
  `manifest.json` and `v/1/index.html` with the published bytes.
- The test archive of the ZIP writer (`test/zip.node.test.ts`) also opened
  with `unzip -t`, `unzip -l` and the `zipfile` module of Python. A name
  with `é`, an empty file and a 3 MiB file in 64 KiB blocks came back with
  the correct check and the correct bytes.
- Removed the stored file of the Plop from the local R2 folder, then
  exported again. The answer began with `200` and stopped after 1,012
  bytes. `curl` reported error 18. The log of the Worker held no exception.
- Not run: a download in a browser, an export of an account with real
  data, a large export on the deployed Worker, and the CPU time of an
  export with many GiB.

## 2026-12-24 dashboard

- Ran both local Workers (the account Worker on port 8789, Ploplet on
  8787) and drove them in Chrome for Testing 157, without a window, at
  1280, 820 and 390 pixels. Two test accounts had four Plops and one Plop.
- The first attempt found a defect that `curl` did not show: each form of
  a dashboard page answered `404`, and the sign-in form of the account
  Worker answered `403`. The browser sent `Origin: null`. See
  `learnings.md` for the cause and the change.
- `GET /dashboard` without a session went to `/login`, then to the
  account Worker. "Continue as" came back through `/auth/callback` to the
  dashboard. The mail link, its confirmation form and the consent page of
  the command line came back the same way. Each time, the dashboard showed
  the Plops of that account only.
- The list showed title, link, last update, version count, size,
  retention and lock state, with Open, Copy link, Download, Manage and
  Delete. Open went to the Plop. Copy link changed to "Copied" after a
  real click. Download saved an archive with 7 entries, and Python read
  it without an error.
- Manage: "Make update key" showed the key one time. "Revoke the key"
  and "Remove version 1" worked, each with its notice.
- Delete at 390 pixels asked for a confirmation. Its button was 322 × 44
  pixels, and the page had no horizontal scroll.
- Sign out went to the home page.
- A claim link showed the Plop, its expiry, and that Pro is not on sale:
  the local account Worker cannot read the prices from Polar. A form on
  that page, with a price, passed the checks of the site and gave "The
  payment did not start." with status `503`.
- The sign-in of the command line, in a browser: `/cli/start`, the mail
  link, the consent page, the callback to a local listener on port 8799,
  and `POST /oauth/token`. A publish with that credential succeeded.
- The page "Continue to the payment" came from a Worker test. A local
  server gave that page to the browser, with the address of Polar changed
  to a local page. The browser went on at once. Without its script, the
  page showed its Continue link.
- Not run: a checkout and a customer portal at Polar, cancel and resume
  with an active plan, a list with more than one page, a password, other
  browsers than Chrome, and the live deployment.

## 2026-12-24 password

- Ran both local Workers and drove them in Chrome for Testing 157, with
  one permanent Plop of a test account.
- The dashboard set the password. The page showed its notice and
  "Password set", and its source held no hash.
- The link then showed "This Plop has a password." and no title. A wrong
  password gave "That password does not open this Plop." and an empty,
  focused field. The right password showed the content. The frame and its
  files loaded from `/k/`, and the address of the page held no pass.
- A change of the password in a second tab sent the open viewer back to
  the password page. The old password then failed, and the new one opened
  the Plop.
- **Lock again** closed the viewer. The `.md` and `.json` addresses in the
  same browser then answered `locked`.
- Ten wrong passwords from one network answered `401`. The next one
  answered `429` with `Retry-After`.
- The end of the unlock showed an hour without its day. An end 12 hours
  away needs the day, so the viewer shows both.
- At 390 pixels the page had no horizontal scroll. The field was 48
  pixels high, and the button 44.
- Not run: Safari, Firefox, an unlock that ends while the viewer is open,
  and the live deployment.

## 2026-12-25 account commands of the CLI

- Ran the CLI of this branch against both local Workers, with Chrome for
  Testing 157 as the browser. Polar is not reachable from a local
  Worker, so a row of the local account database gave the test account
  Pro. The row went back to Free after the check.
- `login` opened the mail form. The mail link, the confirmation and the
  consent page followed, and the command then printed the account. The
  `account.json` file had mode `600`. No output held a credential.
- On Free, `keep` refused with `pro_required`. Its advice was to renew
  Pro or to publish again, which is wrong for an account that never had
  Pro. It now points to the dashboard.
- On Pro, a publish was permanent at once. `keep` changed an owned
  temporary Plop at once, and a second `keep` gave the same answer.
- `keep --json` printed the limits of Free for a Plop that Pro had just
  kept. The saved record held them from the publish. `keep` now removes
  them, and the next update gives the present limits.
- An anonymous Plop: `keep` printed the private link and waited. **Keep
  it** in the browser ended the wait. The update key that the command
  saved then updated the Plop. When the plan ended, the same key got
  `pro_required`. The key could not delete the Plop, and the message
  named the page that can.
- `download` saved a valid zip file with each version, also on Free.
- **Keep** on the dashboard made a temporary Plop permanent.
- At 390 pixels, **Keep** stood out of line with the links next to it,
  and each wrapped line of details started with a dot. Both are fixed,
  and the page has no horizontal scroll at 390 or 1280 pixels.
- Not run: a payment at Polar, Safari, Firefox, and the live deployment.

## 2026-12-25 retention in the answers for agents

- Published a Plop over HTTP on the local Worker. Then called
  `ploplet_status`, `ploplet_extend` and `ploplet_delete` with its token.
  Each of the first three answers named the retention, the latest expiry,
  the limits and the next action.
- The skill stays below 2,048 bytes. Its new line about `keep` and
  `login` took the place of longer words in other lines.
- The random fuzzer (seed 21, 2,000 requests) and the stateful fuzzer
  (seed 22, 300 operations) had no finding.
- Not run: an agent that reads the new skill and keeps a Plop.

## 2026-12-25 100 MiB

- With a local row that gave Pro, the CLI published two files of exactly
  104,857,600 bytes together, and then a second version of the same size
  with other bytes. It checked both. One byte more was refused before a
  request.
- `download` saved both versions in a zip file of 209,717,584 bytes. A
  test of the archive found no error.
- Not run: this upload on the deployed Worker. Cloudflare documents 100 MB
  for one request there, and one file of 100 MiB is larger.
