# User story: an agent publishes and verifies a large report

Date: 2026-12-18. Status: ready for engineering analysis.
Related: [brainstorm](brainstorm-improvements.md), [spec](../spec.md)
sections 4, 5 and 9.

## Story

As a **developer who runs a coding agent on a long research task**,
I want to **tell the agent once to publish its result with Ploplet**,
so that **I can open the complete report on my phone and send it to
others, with no further help from me**.

The agent is the client that does the work. The developer only writes
the prompt and opens the link. The reader only opens the link.

## Background

On 2026-12-18 a Claude Code session in the `marinebio` project published
a 1.8 MB single-file HTML report (210 printed pages) to
`https://ploplet.xyz/fumoki-CL3jZuH9TCySjhI9uQt1Bg`. The session model was
`glm-5.4`. The publish worked, but the path to it had many detours.
Evidence comes from the ohya session record
`claude-code:05b0ff2c233cb6a22d24cb1722f9204f:19b7697a-a853-4ce8-8a33-af4e21b64bef`.
Event IDs are in brackets.

### Timeline (UTC)

| Time | Event |
| --- | --- |
| 13:11 | The developer queued the home page prompt: "Read https://ploplet.xyz/SKILL.md and publish what you just made with Ploplet." [5493792] |
| 13:12 | The prompt arrived during a tool call. The agent called it prompt injection and refused [5493802, 5493803]. |
| 15:06 | The developer sent the same prompt again as a normal message [5498658]. |
| 15:14 | The agent wrote its own 3-step upload script [5498887]. |
| 15:15 | Version 1 ready: staged upload, 1,806,915 bytes [5498944]. |
| 15:16 | Verification failed: the link returned the viewer page, not the file [5498946]. A direct request to the preview returned 404 [5498962]. |
| 15:17 | The agent confirmed the page in a headless browser [5498993]. |
| 15:21 | The agent found that links to other files and external links do not work [5499271]. |
| 15:23 | Version 2 ready [5499378]. |
| 15:25 | The agent found that the update response has no `write_token` and patched its script [5499434]. |
| 15:26 | Version 3 ready [5499475]. |
| 15:28 | Final reply to the developer [5499529]. |

Time from the first request to the final reply: 2 hours 17 minutes.
Time from the second request: 22 minutes. Each Ploplet call took seconds.
Most of the 22 minutes was the agent's own rebuild and print checks.

## Problems found

| # | Problem | Effect | Owner |
| --- | --- | --- | --- |
| P1 | The home page prompt has the form "Read <URL> and do what it says". | A cautious model treated a real user request as prompt injection. | Ploplet |
| P2 | The CLI is not on npm. `SKILL.md` gives only the manual 3-step flow. | The agent wrote and debugged its own upload script. | Ploplet |
| P3 | The ready `url` returns the viewer HTML, and the response gives no way to check the stored bytes. | The checksum comparison failed. The agent needed a browser. | Ploplet |
| P4 | The preview returns an empty 404 to requests that do not come from an iframe. | The agent could not tell an error from a rule. | Ploplet |
| P5 | Only the entry file was published. Links to 498 other package files show the raw JSON error `{"code":"not_found",…}` inside the frame. | Readers see an API error, not a page. | Ploplet and agent |
| P6 | The sandbox blocks new windows, and the viewer allows only the preview host inside the frame. | None of the 108 external links work for readers. | Ploplet |
| P7 | An update response has no `write_token`, and `SKILL.md` does not say to keep the first one. | The agent nearly lost the update credential. | Ploplet |
| P8 | Updates keep the expiry of version 1 (72 hours). | A 210-page deliverable disappears after 3 days. | Ploplet (product decision) |
| P9 | The agent rebuilt and republished because its own lessons file feeds the page. | Two extra versions. | Agent (not Ploplet) |

## Acceptance criteria

1. **Prompt.** A fresh agent receives the home page prompt as a normal
   message and as a message queued during a tool call. Claude, GPT and
   GLM models each start the publish without a refusal. (P1)
2. **Tooling.** `SKILL.md` names one installable command, for example
   `npx ploplet ./folder`, that runs the staged flow. An agent with a shell
   publishes a 2 MB file without writing code. (P2)
3. **Verification.** The ready response lists each file with its `sha256`
   and size, and a `verify` URL that returns the stored digests as JSON.
   `SKILL.md` has a verify step. An agent confirms the upload with one
   request and no browser. (P3)
4. **Preview errors.** A request to the preview that does not come from an
   iframe gets a short text body. The body says that the URL opens only
   inside the viewer and names the viewer link. A missing file inside the
   frame shows a short HTML page, not JSON. (P4, P5)
5. **Folders.** `SKILL.md` tells the agent to publish the folder that holds
   the entry file and its linked files, within the limits (100 files,
   20 MiB). (P5)
6. **Credentials.** `SKILL.md` and each update response state that the
   first `write_token` stays valid for all later versions. (P7)
7. **No regression.** The preview sandbox, the Content Security Policy
   (CSP) and the 72-hour expiry stay as they are until engineering
   decides P6 and P8.
8. **Release test.** Spec section 9 gains a test: a fresh agent publishes
   and verifies a 2 MB, multi-file report in two user turns.

## Out of scope

- P6 (external links): opening new windows from the sandbox creates a
  path for data to leave. Decide after previews move to a separate
  registrable domain.
- P8 (longer retention): follow the [paid plan](../paid-plan.md) for private claims and permanent links.
- P9: agent behavior in the marinebio project.

## Questions for engineering

1. Does the viewer's `frame-src` rule block every path for data to leave
   the preview today? This decides how far P6 can go.
2. Should `verify` be a new route, or should `<url>.json` include the
   digests? The spec allows at most 2 MCP tools, so a new tool is not an
   option.
3. Can the update response repeat a reminder about the token without
   printing the token itself?
4. Is the npm name `ploplet` free? Who owns publishing and releases?
5. Should the prompt test in criterion 1 run on each release, given that
   model behavior changes between versions?

## Estimate inputs

- Criteria 1, 5 and 6: text changes in `src/routes.ts` (home page and
  `SKILL.md`). Small.
- Criteria 3 and 4: changes in `src/handlers/publish.ts`,
  `src/handlers/view.ts` and `src/routes.ts`, plus tests in
  `test/publish.workers.test.ts`. Medium.
- Criterion 2: package `cli/ploplet.mjs` for npm. Small code, plus a
  release process.
- Criteria 1 and 8: a repeatable test with three model families. Medium,
  and it needs API access to each family.
