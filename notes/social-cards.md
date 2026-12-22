# Social cards

Researched 2026-12-22.

## Result

X shows no card for a Plop link, because `robots.txt` denies the page and the image to the X crawler. The page tags and the card image are correct. [routes.ts](../src/routes.ts) holds the rules.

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
- `robots.txt` has one group, `User-agent: *`. It lists the allowed paths, then `Disallow: /`. No `Allow` rule matches a viewer link or its `og.png`. A crawler that honors the file may not fetch either path.
- The Cloudflare bot settings of the zone are off: `fight_mode`, `ai_bots_protection` and `crawler_protection` are all disabled. `cf bot-management get -z <zone>` shows them. Cloudflare also does not manage `robots.txt` for this zone.

Reported by other developers, not confirmed in the X documentation, because `docs.x.com` returned an error:

- The X crawler honors `robots.txt`. The X card validator then gave the error "Fetching the page failed because it's denied by robots.txt".
- X caches `robots.txt` on its side. One report puts the cache time at about 24 hours.

## Consequences

- Every Plop link has no card on X, until the rules change. The home page is allowed, so it can have a card.
- The same rules apply to each platform that honors `robots.txt`. This is not tested for other platforms.
- A link that X has already seen may stay without a card. Test a change with a new Plop link, and allow up to 24 hours for the `robots.txt` cache.
- A Plop without a title gets the card text "An unlisted Plop". Publish with `--title` to get a real title on the card.

## Proposed change, not made

Add a second group for the crawlers that make previews. Allow the viewer links for that group. Keep the group for `*` unchanged, so search engines stay out and the FAQ keeps its promise.

```
User-agent: Twitterbot
Allow: /*-*-*-*
Disallow: /
```

- `/*-*-*-*` matches a path with three hyphens. A viewer link has four names. The other match is an upload path with an id. A `GET` on that path returns an error.
- The pattern also matches `/<slug>.json` and `/<slug>.md`. These views return the text of the entry file. Add longer `Disallow` rules for them, if that matters.
- The test in [discovery.workers.test.ts](../test/discovery.workers.test.ts) expects `User-agent: *` on the first line and `Disallow: /` on the last line. Put the new group between them.
- Add more user agents to the group when a platform needs them, for example `facebookexternalhit`, `Slackbot-LinkExpanding` and `Discordbot`. Confirm first that the platform honors `robots.txt`.

## Sources

- X developer community, "Twitter card image not working due to robots blocking", 2022-11-02: <https://devcommunity.x.com/t/twitter-card-image-not-working-due-to-robots-blocking/179418>
- Google, "How Google interprets the robots.txt specification", updated 2025-09-24: <https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt>. It states that `/$` matches only the root, so the home page stays allowed.

## Open questions

- Does X show a card after the rules change? Test with a new Plop link, after the `robots.txt` cache of X expires.
- Which platforms that honor `robots.txt` must show a card? Each one needs its user agent in the new group.
- Does the X crawler read the wildcard pattern `/*-*-*-*` in the same way as Google? The community report describes one case where the two parsers disagree.
