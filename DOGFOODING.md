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

## 2026-12-27 Shared links

- Opened a local copy of the Walnut OS article in Chrome. The frame filled the desktop and phone viewports. The viewer controls opened on the phone.
- With scripts disabled at 375 × 667, the page showed the text including the 7.27 MB figure. There was no horizontal overflow. With scripts enabled, only the frame showed the article.
- Verified that the live HTML, Markdown and JSON responses gave the same 10,440 characters. Node and curl read the article. The Codex web reader still could not open the link. See the [request checks](notes/agent-reading.md#checks-on-2026-12-27).
