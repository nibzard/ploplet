# Neutral artifact sharing: impact on Ploplet

Research date: 2026-12-25. Status: Niko agreed to the direction on
2026-12-25. The question about the Pro offer is open.

This note reviews a market report about neutral artifact sharing. It adds to
the [competitive analysis](final-plan.md). The [paid plan](../paid-plan.md)
and the [spec](../spec.md) define the scope.

## Decisions

1. Keep Ploplet small. Do not build the platform that the report describes.
2. Put distribution before features.
3. Use the move from one agent to another as the main demo.
4. Document the manifest of the planned export. Do not call it a standard.
5. Keep app state in Plotlet and approvals in Passlet.
6. Add creator analytics only after users ask for it.
7. Hold the wider billing work until the demand review in the paid plan.

## Audience

Niko chose the audience on 2026-12-25: non-technical people who started to
use bots. Examples are Muse, Grok Bot, OpenAI Dots, Hermes and OpenClaw.

Proposed order, not approved: OpenClaw and Hermes, then Grok Bot, then Dots
and Muse. Nobody has tested Ploplet in these bots for this note.

| Bot | A way in | Own sharing | Source |
| --- | --- | --- | --- |
| OpenClaw | Skill from ClawHub. here.now is there. | Not checked | [ClawHub](https://docs.openclaw.ai/clawhub), [here-now skill](https://clawhub.fyi/skills/adamludwin-here-now) |
| Hermes | Skill from a URL to `SKILL.md` | Not checked | [Hermes skills](https://hermes-agent.nousresearch.com/docs/user-guide/features/skills/) |
| Grok Bot | MCP server address in the chat | No documentation found | [Claap guide](https://www.claap.io/blog/grok-bot-mcp) (third party) |
| Dots | Plugins of the ChatGPT account. Custom MCP is reported. | ChatGPT Sites. The link to Dots is not confirmed. | [OpenAI help](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot), [PopMCP](https://www.popmcp.com/ai-clients/openai-dots/) (third party) |
| Muse | MCP server or API by chat. Approval can be necessary. | Spaces, private or public | [Parallel guide](https://parallel.ai/articles/meta-muse-custom-integrations), [Spaces sharing](https://www.allthingsmuse.com/articles/meta-launches-muse-network-shared-spaces/) (third party) |

Muse put titles in the host names of share links. Public DNS data then showed
thousands of links, and Meta stopped the feature for a time
([report](https://ppc.land/meta-halts-muse-share-links-after-6-800-turn-up-in-public-dns-records/)).
Ploplet puts the name in the path, so DNS does not carry it.

Test in each bot, with a new account and only the home page prompt:

1. The bot publishes a page with images and returns a link.
2. The link opens on a phone without an account.
3. On the next day, the bot updates the same link.
4. Count the approvals, the questions and the technical words.

## Verified findings

### here.now gives permanent links for free

Source: [here.now pricing](https://here.now/pricing.md), read on 2026-12-25.

| | here.now anonymous | here.now Free | Ploplet Free | Ploplet Pro (planned) |
| --- | --- | --- | --- | --- |
| Price | $0 | $0 | $0 | $9 a month or $59 a year |
| Account | No | Yes | No | Yes |
| Lifetime | 24 hours | Permanent | 72 hours, up to 30 days | Permanent |
| Versions | None | Latest 10, and daily for 30 days | 10 | 50 |
| Size | 250 MB a file | 5 GB a file, 10 GB in all | 20 MiB a version | 100 MiB |
| Files | 2,500 | 2,500 | 100 | 100 (proposed) |

The here.now Hobby plan costs $4 a month. Its Free plan has 500 sites and one
custom domain.

- Permanent links alone do not justify the price of Pro.
- Ploplet is better on one point here: a link without an account lasts longer.

### Claude Code artifacts can be public

Source: [Claude Code documentation](https://code.claude.com/docs/en/artifacts),
read on 2026-12-25.

- A creator can share a public link. The reader does not sign in.
- Public links are off by default on the Team and Enterprise plans.
- The session needs a claude.ai sign-in. A session with an API key, or on
  Amazon Bedrock, cannot publish.
- Artifacts are off by default in `claude -p`, the Agent SDK and the GitHub
  Action.

The old pitch said that Claude workspaces are locked to an organization. That
is no longer correct. The gap is in scripts, CI jobs and other agents.

### Usage is too low to judge demand

Source: `npm run stats` on 2026-12-24, for 30 days: 2 publishers, 4 new
Plops, 7 views and 1 confirmed `pro_annual` reservation. All the publishes are
from 2026-12-23. The publisher can also be the reader.

## Limits of the market report

- It omits here.now and the other direct competitors.
- Its count of Claude artifacts shows creation. It does not show demand for
  neutral hosting.
- Its go or no-go thresholds are guesses. The report says so.
- The citations in the report are not checked.

## Demo script

1. Ask Claude Code to make a small report and publish it with Ploplet.
2. Open the link on a phone.
3. Select **Remix with agent** and paste the prompt into Codex.
4. Ask Codex for one visible change. Codex publishes a second link.
5. Show both links. The first link does not change.

An update at the same link needs the write token. Do not show the token.

## Interview

Ask 10 non-technical people who use a bot each week. Start with this question:
"What was the last thing your bot made that you wanted to show to someone?"

Then ask:

1. How did you send it? Show me.
2. Who opened it, and for how long did they need it?
3. What went wrong?
4. Would you pay $2 to keep that page? Offer the real price.

## Open questions

- Why does a creator pay $9 a month when here.now keeps links for free?
- Does the higher Free limit of a competitor matter for real agent output?
- Do publishers return within 14 days?
