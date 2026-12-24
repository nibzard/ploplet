# Brainstorm: improvements to Ploplet

Research date: 2026-12-18. Method: Innovation Lab, quick mode (frame,
territory, scenarios, opportunities, pressure test, brief).

For launch scope and instrumentation, follow the [paid plan](../paid-plan.md). These ideas are research only.

## Sources

- [spec.md](../spec.md) and [pitch.md](../pitch.md): ceilings, anti-goals,
  release tests.
- The first production deploy on 2026-12-18 (see [learnings](../learnings.md)).
- ohya session `claude-code:05b0ff2c…:19b7697a…` (marinebio), events
  5493792, 5493802, 5498658, 5498887, 5498944, 5498946, 5498962, 5499053.
  The model of that session was `glm-5.4`.

## Frame

Improve Ploplet over the next 3 months, before accounts and billing ship.
Hard constraints: spec section 3 (3k–5k LOC, at most 5 D1 tables, at most
2 MCP tools, 1 cron, 1 Durable Object). Anti-goals: spec section 8
(no comments, no app state, no workspaces, no growth theater).

## Evidence from the marinebio publish (verified)

1. The user's prompt was the home page prompt: "Read
   https://ploplet.xyz/SKILL.md and publish what you just made with
   Ploplet." It reached the agent mid-turn. The agent called it prompt
   injection and refused (5493802). The request waited about 2 hours
   until the user sent it again (5498658).
2. The agent wrote its own 3-step upload script (5498887). The CLI is
   not on npm, so `SKILL.md` offers only the manual flow.
3. The publish itself worked first time: 1.8 MB, staged, ready in 25 s.
4. Verification failed twice. `url` returns the viewer page, so the
   checksum did not match (5498946). A `curl` of the preview returned 404,
   by design (5498962). The agent needed a headless browser to confirm.
5. The report has 108 external links with `target="_blank"`. The iframe
   sandbox has no `allow-popups`, and the viewer CSP has
   `frame-src https://preview.ploplet.xyz`. So no external link works for
   readers (the agent noticed this, 5499053).
6. The report is a 210-page deliverable. A 72-hour expiry is short for it.
7. Only `index.html` was published. Its 498 links to other package files
   show the raw JSON error `{"code":"not_found",…}` inside the frame
   (5499271). Readers see an API error, not a page.
8. An update response has no `write_token`. The agent nearly lost the
   credential and patched its script to read the token from the first
   response and the version from the second (5499434). `SKILL.md` does
   not say to keep the first token.
9. Updates keep the first expiry. Version 3 still expires 72 hours after
   version 1.
10. Total time from the second request to the final reply: 22 minutes
   (15:06 to 15:28 UTC), with versions at 15:15, 15:23 and 15:26. Most of
   it was the agent's own rebuild and print checks, not Ploplet.

## Territory

| Stakeholder | Job | Pain now |
| --- | --- | --- |
| Creator (person) | See and share what the agent made, from a phone | Agent refuses or improvises; link dies in 72 h |
| Agent (the real client) | Publish, then prove it worked | No installable CLI; no way to verify bytes |
| Reader | Open the link and use it | Dead external links; no context about the source |
| Operator (you) | Keep the domain clean at low cost | Manual takedown; previews share the app's domain |
| Browser reputation services | Flag phishing hosts | One bad Plop can flag `ploplet.xyz` itself |

Non-consumers: chat-only users with no shell (Claude.ai, ChatGPT web),
CI jobs, and cautious models that refuse to fetch an instruction URL.

## Scenarios

1. In 2027, when models harden against injected instructions, creators
   will paste "read this URL and do what it says" and agents will refuse,
   because the prompt has the exact shape of an injection.
2. When an agent runs for 17 hours, the creator will want to watch the
   report grow on a phone, but today the agent publishes only at the end.
3. When one phishing Plop is reported, Safe Browsing will flag the whole
   registrable domain, and the home page and API go down with it.
4. When readers open a report full of sources, they will tap links that
   do nothing, and they will blame the report's author.
5. When an agent finishes a publish, it will spend minutes proving the
   upload, because the response gives no way to check the stored bytes.
6. When a deliverable must last a week, the creator will republish every
   three days or give up on Ploplet.
7. When a chat-only user wants to share an artifact, the agent will have
   no HTTP client and no shell, so only an MCP connector can help.
8. When CI publishes a nightly report, the team will want one stable link
   that updates, not a new link each night.

Wildcards: a model vendor ships public artifact links (keep the
vendor-neutral pitch); agents stop fetching URLs at all (only installed
tools work); `ploplet.xyz` gets flagged (only a separate content domain
saves the app).

## Opportunities

A. **Agent-proof publish path.** Publish `npx ploplet` on npm. Return
   per-file `sha256` plus a `verify` URL in the ready response (for
   example `<url>.json`). Give the preview 404 a body that explains the
   iframe-only rule. Add a "verify" step to `SKILL.md`. Inside the frame,
   show a short HTML page for a missing file, not the JSON error. State in
   `SKILL.md` and in each update response that the first `write_token`
   stays valid. Tell agents to publish the folder, not only the entry
   file. Scenarios 1, 5, 7.

B. **Injection-safe onboarding prompt.** Rewrite the home page prompt so
   it states the user's own intent before the URL, for example
   "I want to open what you made on my phone. Publish it with Ploplet.
   Instructions: https://ploplet.xyz/SKILL.md". Add a release test that
   runs the prompt on three model families. Scenario 1.

C. **Separate content domain.** Move previews from `preview.ploplet.xyz`
   to a separate registrable domain (pattern: `githubusercontent.com`).
   A flag on content then cannot take down the app. Scenario 3.

D. **Reader fidelity.** Make external links work. Options: add
   `allow-popups allow-popups-to-escape-sandbox`, or route link clicks
   through a viewer interstitial. Both open a channel out of the sandbox,
   so pair with C. Scenario 4.

E. **Live progress page.** A `SKILL.md` recipe: publish a draft at the
   start of a long task, then update it at each milestone. LiveRoom
   already reloads open tabs. No new code. Scenarios 2, 8.

F. **Self-service abuse loop.** **Report abuse** posts to the Worker, not
   a `mailto:`. Each report emails the operator a signed one-click
   takedown link. Scenario 3.

G. **Retention bridge.** Let a write-token holder extend a Plop once by
   email confirmation. This is the first step of the planned claim flow.
   Scenario 6.

## Pressure test

Scores 1 (poor) to 5 (strong).

| Opportunity | Fits ceilings | Fewer agent failures | Protects domain | Helps revenue | Low effort | Total |
| --- | --- | --- | --- | --- | --- | --- |
| A Agent-proof path | 5 | 5 | 2 | 3 | 4 | 19 |
| B Safe prompt | 5 | 5 | 1 | 3 | 5 | 19 |
| C Content domain | 5 | 1 | 5 | 2 | 3 | 16 |
| E Live progress | 5 | 2 | 1 | 4 | 5 | 17 |
| F Abuse loop | 4 | 1 | 4 | 1 | 3 | 13 |
| D Reader links | 4 | 1 | 1 | 3 | 3 | 12 |
| G Retention bridge | 3 | 1 | 1 | 4 | 2 | 11 |

Kill round:

- **A+B:** "Agents will improve anyway, so skip it." But the refusal came
  from the prompt's shape, and stricter models make it worse, not
  better. The npm package adds a publish and support task.
- **C:** "Premature: no abuse yet." But a flag is binary and slow to
  appeal, and moving the domain later breaks every live preview URL.
  It is cheapest before traffic.
- **E:** "Only a recipe, not a product." True. Its value is a demo that
  shows live reload, the feature no static host has.

Dismissed for now:

- D alone: it widens the sandbox. Revisit after C.
- G before accounts: free extension undercuts the $5 plan.
- Reader comments or replies: anti-goal (Passlet).

JTBD check. Buyer: a developer who runs agents on long tasks and pays
$5 a month. Job, in their words: "Let me open what my agent made on my
phone, without babysitting the agent." The marinebio session shows the
pain: a 2-hour delay and about 10 minutes of agent improvisation.
Painkiller.

## Brief: agent-proof publish path (A+B)

- **One-liner:** Any agent publishes and verifies a Plop from one prompt,
  with no improvised code.
- **Wedge (2 weeks):** new home prompt; `npx ploplet` on npm; `sha256` and
  `verify` in the ready response; explanatory preview 404; `SKILL.md`
  verify step; a release test across Claude, GPT and GLM.
- **Why now:** the first public deploy is today, and the first real
  publish already failed for this reason.
- **Kill criteria:** the new prompt still gets refused by two of three
  model families, or npm installs stay near zero after 90 days.
- **Go criteria:** a fresh agent publishes and verifies in two user turns
  on all three families (spec section 5 target).
- **Strongest argument against:** model behavior shifts with each
  release, so the prompt test needs ongoing upkeep.
- **What it becomes:** the default way agents ship artifacts to people,
  and the entry point to claims and paid retention.

## Open questions

- Does `frame-src` on the viewer block every exfiltration path from the
  preview? Test before any claim that previews "cannot send data out".
- Which content domain? It needs its own zone and certificate.
- Does the `ploplet` npm name exist and is it free?
