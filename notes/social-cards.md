# Social cards

Researched 2026-12-22.

## Result

X showed no card for a Plop link, because `robots.txt` denied the page and the image to the X crawler. The page tags and the card image are correct. [routes.ts](../src/routes.ts) holds the rules.

The rules changed on the same day. After a deployment, each crawler that makes a link preview, or opens a link for a person, has a group with `Allow: /`. Search engines and the crawlers that train models read the last group, as before. See [Change of 2026-12-22](#change-of-2026-12-22).

## The case that was checked

A Plop was published and shared on X after the deployment that added the card images. All times are UTC.

| Time | Event | Source |
| --- | --- | --- |
| 18:02:16 | Commit `174fbf3` adds the card images. | `git log` |
| 18:06:17 | Last production deployment. | `npx wrangler deployments list --env production` |
| 18:15:20 | The Plop `minisu-zeyodu-zunuyu-dosumo` is created. | Production D1, table `plops` |
| about 18:17 | The link is posted on X. | Post age in a screenshot that was taken at 18:40 |
| 18:41:11 | The first request for `/<slug>/og.png`. | R2 upload time of `<id>/og-v1.png` |

Verified:

- The Plop is 9 minutes newer than the deployment, so an old deployment is not the cause.
- The HTML page has the correct tags: `og:image`, `twitter:image` and `twitter:card` = `summary_large_image`. The image is a PNG of 1200 × 630 pixels.
- The Worker renders a card image on the first request and stores it in R2. The object for this Plop has an upload time of 18:41:11, which is the first test request. Thus no crawler requested the card image in the 26 minutes after the post.
- At that time, `robots.txt` had one group, `User-agent: *`. The group listed the allowed paths, then `Disallow: /`. No `Allow` rule matched a viewer link or its `og.png`. A crawler that honors the file could not fetch either path.
- The Cloudflare bot settings of the zone are off: `fight_mode`, `ai_bots_protection` and `crawler_protection` are all disabled. `cf bot-management get -z <zone>` shows them. Cloudflare adds no rules to the file of this zone. When the Worker answered 404 for `/robots.txt` (a request over `http://`, or a request to the preview host), Cloudflare served its Content Signals Policy text. That text has comments and no rules.

Reported by other developers, not confirmed in the X documentation, because `docs.x.com` returned an error:

- The X crawler honors `robots.txt`. The X card validator then gave the error "Fetching the page failed because it's denied by robots.txt".
- X caches `robots.txt` on its side. One report puts the cache time at about 24 hours.

## Consequences

- Before the change, each Plop link had no card on X. The home page was allowed, so it can have a card.
- The same rules apply to each platform that honors `robots.txt`.
- A link that X has already seen can stay without a card. Test a change with a new Plop link, and allow up to 24 hours for the `robots.txt` cache of X.
- A Plop without a title gets the card text "An unlisted Plop". Publish with `--title` to get a real title on the card.

## Change of 2026-12-22

The design of this section is replaced. See [Change of 2026-12-26](#change-of-2026-12-26-gemini).

One group for each crawler, then the group for `*` last. [routes.ts](../src/routes.ts) holds the lists `previews` and `agents`.

| Crawler | Used for | `robots.txt` | Source |
| --- | --- | --- | --- |
| `Twitterbot` | Card on X | Honors, by a report of developers | X developer community |
| `facebookexternalhit` | Previews on Facebook, Instagram and Messenger | Honors, but can bypass the rules for security checks | Meta |
| `meta-externalfetcher` | Fetches a link that a person gives to Meta AI | Can bypass the rules | Meta |
| `ChatGPT-User` | Opens a link for a person in ChatGPT | Rules "may not apply" | OpenAI |
| `Claude-User` | Opens a link for a person in Claude | Honors | Anthropic |
| `Claude-Agent` | Hosted browser of Anthropic | The article speaks of "allowing or disallowing" the traffic | Anthropic |
| `Perplexity-User` | Opens a link for a person in Perplexity | Ignores, as a rule | Perplexity |
| `MistralAI-User` | Opens a link for a person in Vibe | Honors | Mistral |
| `Google-Agent` | Agents on Google infrastructure | Ignores, in general | Google |
| `Google-GeminiNotebook` | Reads a source that a person adds | Ignores, in general | Google |
| `Google-Lens` | Reads a link that a person submits to Lens | Ignores, in general | Google |
| `GoogleMessages` | Previews in Google Messages | Ignores, in general | Google |
| `DuckAssistBot` | AI answers of DuckDuckGo | Honors, 72 hours after a change | DuckDuckGo |

Not confirmed by the platform, and in the list `previews`: `LinkedInBot`, `Slackbot-LinkExpanding`, `Slack-ImgProxy`, `Discordbot`, `TelegramBot`, `Pinterestbot`, `BingPreview`, `MicrosoftPreview`. A wrong token in `robots.txt` has no effect, so the risk is small.

These crawlers have no group, so they read the group for `*`: search engines (`Googlebot`, `bingbot`, `Applebot`, `Claude-SearchBot`, `PerplexityBot`, `OAI-SearchBot`, `MistralAI-Index`, `meta-webindexer`), crawlers that train models (`GPTBot`, `ClaudeBot`, `MistralAI-Training`, `meta-externalagent`) and, until 2026-12-26, the control token of Google (`Google-Extended`). See [Change of 2026-12-26](#change-of-2026-12-26-gemini).

Reasons for each part of the design:

- `Allow: /` and not `Allow: /*-*-*-*`. Each parser reads `Allow: /` in the same way. A wildcard pattern depends on the parser. The crawler can then also read the `.md` and `.json` views of a Plop. These views show the text of the entry file to anybody who has the link. The crawler has the link because a person shared it.
- One group for each crawler. The parser of Python gives a group with many `User-agent` lines only to the last name. Google merges the groups with the same name, and uses the group with the most specific name. Python uses the first group that applies. Both work when each name has its own group, and `*` is last.
- The last group allows more paths: `/?*`, `/og.png`, `/assets/`, `/mark.svg`, `/v1/`, `/ploplet`, `/mcp$` and `/health$`. Google compares the query string with the rule, so `/$` alone denies `/?utm_source=x`.
- `Allow: /?*` and not `Allow: /?`. The parser of Python drops the empty query and reads `Allow: /?` as `Allow: /`. That opens every Plop for a tool that uses that parser.
- `Allow: /mcp$` and not `Allow: /mcp`. The prefix also allows a Plop such as `/mcp-bbb-ccc-ddd`. A parser that reads `$` as a literal character denies the address. That is safe.

Checks:

- The test in [discovery.workers.test.ts](../test/discovery.workers.test.ts) reads the groups. It fails when a rule of the last group allows a path that starts a viewer link.
- A scratch check read the new file with `urllib.robotparser` of Python 3.12.3 and with a matcher that follows the rules of Google. It used 18 named user agents, 15 other user agents and 47 paths: 3102 checks, 0 problems. The new file has 1037 bytes and 22 groups. The old file failed 1782 of the same checks.

## Change of 2026-12-26: Gemini

Gemini refused a Plop link with this text: "The website owner has opted out of allowing automated tools like me to access or read their pages."

Verified:

- The live `robots.txt` had no group for `Google-Extended`. The token read the group for `*`, which denies each Plop.
- Google writes that the token controls two uses: training of its models, and grounding in its generative AI products outside Search. No setting separates the two.
- The token has no user agent of its own. Server logs cannot show it.

Not verified:

- Google does not write that Gemini applies the token to a link that a person pastes. The cause is an inference from the text of the refusal and the rules.
- One developer found the user agent `GoogleAgent-URLContext` in a server log after a Gemini request. The Google list of fetchers does not name it.

Decision of the owner: Ploplet is friendly to every AI. This includes `Google-Extended`, although the token also permits training by Google.

Design:

- The group for `*` has `Allow: /`. A new AI or a new app can read a Plop, and `robots.txt` needs no change.
- One group names the crawlers that collect pages with no request from a person: search indexes, training sets and archives. They read the public documents only. [routes.ts](../src/routes.ts) holds the list `collectors`.
- `Googlebot` and `GoogleOther` are in that list, so Google does not collect Plops with them. The signal `ai-train=no` stays in each group, but no source says that Google honors it. The privacy page describes the exception.
- The preview origin has the same two groups. The `.json` view gives file addresses on that origin, and the earlier `Disallow: /` denied them to each AI.
- Each Plop response has `X-Robots-Tag: noindex`, for a search engine that the list does not name. A crawler reads the header only if `robots.txt` lets it fetch the page.
- `urllib.robotparser` reads one group with many `User-agent` lines correctly. A check on 2026-12-26 showed this. The note of 2026-12-22 says the opposite.

Permission is not sufficient: the HTML of a Plop had no content. See [agent-reading.md](agent-reading.md).

Sources, read on 2026-12-26:

- Google, "Robots meta tag, data-nosnippet, and X-Robots-Tag specifications": <https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag>
- Google, "Overview of the Google-Extended token": <https://developers.google.com/crawling/docs/google-extended>
- Google AI Developers Forum, a report of one developer: <https://discuss.ai.google.dev/t/gemini-app-intermittently-says-it-cannot-access-a-public-page-after-fetching-it-http-200/218175>. Its author also saw refusals after a successful fetch, so the rule is not the only cause.

## Other findings of 2026-12-22

- A request over `http://` got the JSON 404, because the Worker compares the origin with `APP_ORIGIN`. The Worker now answers with a redirect to `https://` for known origins: 301 for `GET` and `HEAD`, 308 for other methods.
- No page had a `description` tag. The page shell now sets it.
- The page shell adds `<link rel="alternate" type="text/markdown" href="/SKILL.md">` to each page. A Plop page now points the link to its own `.md` view. An agent that follows the link reads the Plop and not the skill.
- `www.ploplet.xyz` has no DNS record, so that address does not open the site. Not changed.
- The home page has the title "Ploplet" and no other words. Not changed.
- The Plop page answered the X crawler in 125 ms, and the card image in 190 ms. A first render of a card takes less than 200 ms in the local test.

## Sources

All sources were read on 2026-12-22.

- X developer community, "Twitter card image not working due to robots blocking", 2022-11-02: <https://devcommunity.x.com/t/twitter-card-image-not-working-due-to-robots-blocking/179418>
- Google, "How Google interprets the robots.txt specification": <https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt>. It states that `/$` matches only the root, and that the query string is part of the compared text.
- Google, "Google's user triggered fetchers": <https://developers.google.com/search/docs/crawling-indexing/google-user-triggered-fetchers>. "Because the fetch was requested by a user, these fetchers generally ignore robots.txt rules."
- Google, "Overview of Google common crawlers": <https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers>
- OpenAI, "Bots": <https://developers.openai.com/api/docs/bots>. It names four tokens only: `OAI-SearchBot`, `OAI-AdsBot`, `GPTBot`, `ChatGPT-User`. A change to `robots.txt` takes about 24 hours.
- Anthropic, "Does Anthropic crawl data from the web and how can site owners block the crawler?": <https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler>. The bots honor `robots.txt`.
- Anthropic, "How do Anthropic hosted browsers identify themselves": <https://support.claude.com/en/articles/18234133-how-do-anthropic-hosted-browsers-identify-themselves-when-they-browse-the-web-on-a-user-s-behalf>. The token is `Claude-Agent`.
- Perplexity, "Perplexity crawlers": <https://docs.perplexity.ai/guides/bots>. `Perplexity-User` "generally ignores robots.txt rules". A change takes up to 24 hours.
- Mistral, "Robots": <https://docs.mistral.ai/robots>. `MistralAI-User` does the requests of a person in Vibe.
- Meta, "Meta web crawlers": <https://developers.facebook.com/docs/sharing/webmasters/web-crawlers/>. "Crawlers may cache the contents of `robots.txt` for up to 24 hours."
- DuckDuckGo, "DuckAssistBot": <https://duckduckgo.com/duckassistbot.html>. A change takes effect after 72 hours.
- Cloudflare, "robots.txt setting": <https://developers.cloudflare.com/bots/additional-configurations/managed-robots-txt>. A domain without its own `robots.txt` gets the Content Signals Policy text.
- Roe AI, "Browser Agents: User Agents, CAPTCHAs and Blocking" (a guide of a vendor, not a primary source): <https://www.roe-ai.com/guides/browser-agents>

## Open questions

- Does Gemini read a Plop after the deployment? Test with a new Plop link, at least 24 hours after the deployment.
- Google plans to support the token `__usage_ai-training` in early 2027. Must `robots.txt` name it, and does Gemini still read a link then?
- Does X show a card after the deployment? Test with a new Plop link, at least 24 hours after the deployment.
- Does X open a link without a scheme as `http://`? No source was found. The redirect makes the question less important.
- Which user agent does Grok of xAI use? No documentation was found.
- Which platforms honor `robots.txt`? Each one that honors it needs its token in the list, or it cannot show a card.
- Does Copilot need `bingbot` to read a link? `bingbot` stays out of Plops today.
- Must `www.ploplet.xyz` open the site? That needs a DNS record, a custom domain in `wrangler.toml` and a redirect in the Worker.
- Must the home page have a longer title, for example "Ploplet · One file. One live link."?
