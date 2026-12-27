# How an AI reads a Plop

Researched 2026-12-26.

## Result

The page of a Plop gives an AI the direct links to the original files, one note, and the text of the entry file. The AI needs no special header and no second request to answer a question about an HTML, Markdown or CSV Plop. For a PDF, an image or a video it opens the link. Ploplet converts nothing.

## Verified findings

- Before this change, the HTML of a Plop had the title and the controls only. The content was in the frame.
- The `.md` view gave the first 16,384 bytes of the HTML source. For the example `bugabo-yuhuso-gubuhe-rekaze` that was almost all styles: 36 of 13,354 readable characters.
- Each download had the type `application/octet-stream`. The Gemini URL tool lists the types that it supports, and that type is not in the list. `application/pdf` and `text/plain` are.
- The Gemini URL tool retrieves only the URLs that the user gives, "not any content from nested links". So a list of links is not sufficient, and the page also has the text. This is the documentation of the API. The Gemini app can differ.
- The parser of Workers (`HTMLRewriter`) throws an error for some broken pages, for example `<xmp>` inside `<select>`, or 200,000 open `<div>` elements. The view then gives the source.

## Test in the Gemini app

All times are UTC on 2026-12-26. The deployment was at 14:54.

- 15:08: `GoogleAgent-URLContext` fetched a Plop and got `200`. Gemini answered that it could not access the page.
- 15:24:20: the same agent fetched `/html-to-link`, and Gemini quoted it correctly. An earlier attempt with this page had failed.
- 15:24:21: `Googlebot` fetched `/robots.txt`.
- After that, Gemini quoted the example `pehanu-rimire-humimu-nirama` correctly. The quoted text is only in the `<noscript>` block of the page. So Gemini reads `<noscript>`, and `noindex` does not stop it.
- Later, Gemini gave a correct summary of the Plop from 15:08, with its text and its five files. Its entry file has about 4.3 MB, and its page has about 41 KB.

An old copy of `robots.txt` at Google can explain the first failure. This is not proven, because Gemini also fails at random. A test needs more than one attempt, each in a new chat. Gemini without an account did not fetch pages in our test.

## Reported by others

- In the tests of Natzir Turrado, the Gemini app opened 29 of 35 pages with `noindex` and 34 of 35 without it. It opened no page of 170 KB or more, and no page with more than 2,000 elements, if the page was not in the index of Google.
- In the tests of Resoneo, ChatGPT, Claude, Gemini and Grok read `<noscript>`. ChatGPT, Claude and Gemini do not run scripts and do not read frames.
- In the tests of Checkly, coding agents such as Claude Code and Cursor ask for `text/markdown`. ChatGPT does not.

## Design

- [text.ts](../src/core/text.ts) reads the entry file and removes the tags, styles and scripts. The limit is 65,536 characters. It reads at most 1 MiB of an HTML file.
- [viewer.ts](../src/handlers/viewer.ts) puts the title, text and file links in an `<article>`. It escapes publisher text and labels it as untrusted. The script makes the article `inert` and keeps it behind the interactive preview, so a reader that runs scripts also gets the text. Focus and screen readers skip it. A new version removes it, because its text is then old.
- The list shows the encoded address and not the raw file name. A publisher picks the name, and must not be able to write instructions into the list.
- The note states a fact. Careful agents refuse a page that gives them commands. See the entry of 2026-12-18 in [learnings.md](../learnings.md).
- HTML downloads as `text/plain`, so no browser runs it from that address.

## Checks on 2026-12-27

- Cloudflare recorded a request from `GoogleAgent-URLContext` at 19:26 UTC for the reported Plop. It returned 200 and 19,038 bytes. The user reported that Gemini could not read it. No request identified itself as ChatGPT in the results for that link.
- The web reader in Codex could not open the link or the home page. A live Worker tail showed the control requests on both sides of the test. It showed no request from the reader. A reader can fail before the viewer code runs.
- The public model from the [gallery](../src/examples.ts) has identical bytes on [Ploplet](https://preview.ploplet.xyz/v/bugabo-yuhuso-gubuhe-rekaze/2/index.html?download=1) and [GitHub](https://raw.githubusercontent.com/nibzard/ploplet/main/examples/miyuma/index.html). The reader opened only the GitHub copy. The hosts, paths and response headers differ. This cannot establish a domain reputation block.
- The [reader test](../test/publish.workers.test.ts) discards scripts, frames and `noscript` blocks. It lost the entire entry before the change. It now finds the text and all file links in the first response.

After deployment, the live page, Markdown response and JSON response gave the same 10,440 characters of entry text. The web reader still failed. The Worker saw both control requests and no request from that reader during the retry.

Cloudflare blocked Python's default `urllib` client twice with [error 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/). The zone firewall events from 19:20 to 19:49 UTC showed two [Browser Integrity Check](https://developers.cloudflare.com/waf/tools/browser-integrity-check/) blocks. Both matched our Python checks. Neither matched the assistant tests. Node's default `fetch` and `curl` received 200. Check firewall events separately from Worker logs.

### Cloudflare exception on 2026-12-27

The [configuration rule](https://developers.cloudflare.com/rules/configuration-rules/settings/#browser-integrity-check) named `Allow standard readers on shared Plop pages` sets `bic` to false for HTTPS `GET` and `HEAD` requests on `ploplet.xyz` with a four-part link, including the `.md` and `.json` views. The zone setting stays on. Use `cf rulesets entrypoint get http_config_settings -z ploplet.xyz` to inspect the rule. Disable that rule to restore the previous behavior.

The plan rejects regular expressions. The rule checks the number of hyphens, total path length and suffix. It excludes nested paths and `/open-html-on-phone`. Some invalid names can match. The [Worker](../src/routes.ts) still validates each name and checks access. Check this exception before adding another public page with three hyphens.

- Python's default reader changed from 403 to 200 on the shared link. All three views returned the same text and kept `noindex`. A second public example also returned 200.
- Python still received 403 on the home page, the phone guide, the limits endpoint, the card image and `robots.txt`. An `OPTIONS` request for the shared link also received 403.
- The web reader still failed. At 19:52 UTC the Worker saw both control requests and no request from the reader between them.

### Consumer app tests on 2026-12-27

The owner tried the same unlisted article in Claude, ChatGPT and Gemini. Cloudflare request analytics and firewall events for 19:53–19:58 UTC showed the following results.

- At 19:56 UTC, `Claude-User` requested [robots.txt](https://ploplet.xyz/robots.txt) and the article. Both returned 200. Claude discussed the article and said it had received a summary.
- ChatGPT reported that its browser could not access the page. Gemini reported a restriction on web search. Neither gave article details.
- No request from an identifiable OpenAI or Google client appeared in the results. No firewall block appeared. This does not distinguish an upstream refusal, a cached result or a decision to skip retrieval.

At 20:00 UTC, the owner reported success with Mistral Vibe and Claude. ChatGPT and Gemini still failed. Cloudflare recorded four successful page requests and one successful `.json` request from `MistralAI-User`. Its requests for `.txt`, `/raw` and the direct preview returned 404. The [viewer routes](../src/routes.ts) do not offer those suffixes. The owner got an answer with the existing routes.

From 19:58 to 20:02 UTC, no request identified itself as an OpenAI or Google client. Cloudflare recorded no firewall events. Some requests used generic browser or curl identifiers. Those cannot establish which assistant sent them.

The owner also reported that Grok read the article. The request analytics available at 20:02 UTC showed no request labeled Grok or xAI. The result comes from the app test.

### How Mistral Vibe read the article on 2026-12-27

The owner supplied the transcript. The answer of 7.27 MB for each active microVM is correct, and all other memory figures match the article. The first fetch did not give Vibe the text. It described "a file-share landing page with minimal content".

Cloudflare recorded these requests (UTC):

- 20:00:19 to 20:00:30: `MistralAI-User` got the page four times with status 200. It also requested `/live`. Only the viewer script opens that address, so this reader runs scripts.
- 20:00:20 and 20:00:30: its requests for the preview file returned 404. The preview origin returns the file only with `Sec-Fetch-Dest: iframe`. The logs do not show the headers of the reader.
- 20:00:30: it got the `.json` view with status 200. That view contains the answer, but Vibe continued to search. The reason is unknown.
- 20:00:31 and 20:00:33: `/raw` and `.txt` returned 404.
- 20:00:51 and 20:00:54: a `curl` client got the page twice. This fits the transcript, where Vibe reads the raw HTML and then "the rest". The client did not identify itself as Mistral.

At that time, the viewer script removed the `<article>`. In Chrome with scripts, `document.body.innerText` on the live page was only `Ploplet`. A reader that runs scripts and does not read the frame thus lost the text. A reader that does not run scripts got it. The script now keeps the article. In a local test in Chrome, `innerText` holds the entry text. The [viewer test](../test/viewer.node.test.ts) covers this.

Vibe also described the prompt behind **Remix with agent** as an attempt to steer agents. That prompt is in the `data-copy` attribute of the button in the raw HTML.

## Open questions

- Will ChatGPT and Gemini consistently summarize a pasted link in a fresh chat? A successful download alone cannot confirm this.

- Does Vibe answer after its first fetch when the live page keeps the article?
- Does the Gemini app open a PDF from the list?
- Can a Plop with a long text and many files pass 170 KB? The text limit is 65,536 characters, and escaped or non-Latin text needs more bytes.
- A page that JavaScript builds has almost no text. Must `SKILL.md` ask the publisher for a text summary?

## Sources

All sources were read on 2026-12-26.

- Natzir Turrado, tests of the Gemini app: <https://natzir.com/en/seo/gemini-ai-mode-noindexed-urls/>
- Google, "URL context": <https://ai.google.dev/gemini-api/docs/url-context>
- Resoneo, crawler tests: <https://think.resoneo.com/sentinel/geo-llm-crawler-report.html>
- Checkly, "The Current State of Content Negotiation for AI Agents": <https://www.checklyhq.com/blog/state-of-ai-agent-content-negotation/>
- Anthropic, "Web fetch tool": <https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool>
