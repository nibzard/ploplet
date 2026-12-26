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
- [viewer.ts](../src/handlers/viewer.ts) puts the block in `<noscript>`. All text of the publisher is escaped and has a mark as untrusted.
- The list shows the encoded address and not the raw file name. A publisher picks the name, and must not be able to write instructions into the list.
- The note states a fact. Careful agents refuse a page that gives them commands. See the entry of 2026-12-18 in [learnings.md](../learnings.md).
- HTML downloads as `text/plain`, so no browser runs it from that address.

## Open questions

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
