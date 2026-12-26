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

## Reported by others

- In the tests of Resoneo, ChatGPT, Claude, Gemini and Grok read `<noscript>`. ChatGPT, Claude and Gemini do not run scripts and do not read frames.
- In the tests of Checkly, coding agents such as Claude Code and Cursor ask for `text/markdown`. ChatGPT does not.

## Design

- [text.ts](../src/core/text.ts) reads the entry file and removes the tags, styles and scripts. The limit is 65,536 characters. It reads at most 1 MiB of an HTML file.
- [viewer.ts](../src/handlers/viewer.ts) puts the block in `<noscript>`. All text of the publisher is escaped and has a mark as untrusted.
- The list shows the encoded address and not the raw file name. A publisher picks the name, and must not be able to write instructions into the list.
- The note states a fact. Careful agents refuse a page that gives them commands. See the entry of 2026-12-18 in [learnings.md](../learnings.md).
- HTML downloads as `text/plain`, so no browser runs it from that address.

## Open questions

- Does the Gemini app read the page after the deployment? Does it open a PDF from the list?
- A page that JavaScript builds has almost no text. Must `SKILL.md` ask the publisher for a text summary?

## Sources

All sources were read on 2026-12-26.

- Google, "URL context": <https://ai.google.dev/gemini-api/docs/url-context>
- Resoneo, crawler tests: <https://think.resoneo.com/sentinel/geo-llm-crawler-report.html>
- Checkly, "The Current State of Content Negotiation for AI Agents": <https://www.checklyhq.com/blog/state-of-ai-agent-content-negotation/>
- Anthropic, "Web fetch tool": <https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-fetch-tool>
