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
