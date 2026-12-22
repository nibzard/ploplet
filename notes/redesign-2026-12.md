# Ploplet redesign exploration

Date: 2026-12-22. Status: Night direction built and deployed to ploplet.xyz on 2026-12-22.

## Sources

- [resend.com](https://resend.com), captured 2026-12-22 at 1440 × 900.
- [anoma.ly/hex/annotate](https://anoma.ly/hex/annotate/), captured 2026-12-22 at 1440 × 900.
- Apple Liquid Glass, the iOS 26 design language: glass only for controls that float over content.
- Current site: [ploplet.xyz](https://ploplet.xyz) and the three example Plops.

## Verified findings

- Both references use a dark canvas, a large editorial serif headline, one tactile hero object, quiet sans body text and glass pill controls. anoma.ly marks a headline word with a hand-drawn coral pen circle.
- Link names map one-to-one to katakana. [`src/core/links.ts`](../src/core/links.ts) builds each name from three syllables of the kana table (a vowel, or one consonant and a vowel). So `rayuka-kinato-sunaki-oneko` is ラユカ・キナト・スナキ・オネコ, and every link has a unique 12-kana form.
- The page CSP is `default-src 'none'` with `img-src data:`. Self-hosted fonts need `font-src 'self'`, and image assets need `img-src 'self'`. Files in `public/` are served through the `ASSETS` binding.
- The [design register](../agents.md) asks for one 640 px column with no hero and no card grids. A redesign must update that section and [`../letware/design.md`](../../letware/design.md).

## Round 1 (Codex ImageGen, four concepts)

Obsidian (Resend-like), Liquid Glass (light, iOS 26), Ink and Margin (anoma.ly-like, drop mascot), Terminal Luxe (glass terminal). Owner feedback:

- No phone mockups and no abstract glass drop. Every element must mean something and use its space.
- The owner liked the drop character from Ink and Margin.
- Explore anime aesthetics, because the link names are kana, with a glass, future-looking finish.
- The current logo does not fit. Avoid an AI-slop look.

## Round 2 brief

Motifs, each with a job: the name card (link in romaji and katakana with real status), the vermilion seal (hanko) that means "published and verified", the character Plop that shows product states, and glass only for floating elements.

## Round 2 results

- The name card, the per-link seal and real example screenshots form one system across the homepage, the viewer dock, the 404 page and a social card.
- Codex built the Day, Night and Surfaces mockups as HTML and CSS around one raster character, so the layouts can be built.
- The seal grid is verified: columns read right to left, each top to bottom, one name per column.
- Gaps: the character is drawn in 1930s rubber-hose style (gloves, sneakers), not anime. The logo is not decided. Glass appears only as dark panels.
- The site sends no `og:image` today. A social card per Plop needs PNG rendering at the edge.

## Round 3 decisions (owner, 2026-12-22)

- Direction: Night. The name seal is the mark and the main motif.
- Kana appear only inside seals. Copy stays in English.
- Use the existing character art as it is.
- Future idea: treat seals like QR codes, so the web app can decode a seal with the camera and open its link. The grid is already deterministic, one kana per syllable.

## Round 3 build

- `src/core/seal.ts` draws seals from Noto Sans JP outlines (`src/core/kana.json`, OFL), with an SVG ink filter. `/mark.svg` serves the mark and the favicon.
- Homepage: hero with Plop stamping a name card, prompt panel, example cards with screenshots and seals, three steps with Plop states, questions with agent entry points.
- The 404 page shows the sad Plop and a faded seal of the attempted link. The viewer dock is a glass name card with the link's seal.
- Assets: `public/assets/` holds about 270 KB (font, character art, example screenshots), served by `/assets/*` with a one-day cache. The CSP allows `img-src 'self'` and `font-src 'self'`.
- Example screenshots are static. Refresh them in `public/assets/example-<n>.webp` when an example changes.

## Open questions

- Should the per-link seal appear in the viewer, the social preview card and the CLI output?
- `../letware/design.md` still describes the old shared theme. Update it, or let each product diverge.
- A per-Plop social card (`og:image`) needs PNG rendering at the edge.

## Phone hero, second pass (2026-12-22)

Verified in Chromium at 430 × 745, 390 × 664, 375 × 553 and 320 × 568.

- Safari toolbars leave about 745 px of height on a 430 × 932 iPhone. The
  `max-height: 780px` rule for short phones matched it and moved Plop below
  the prompt. The rule is gone; every phone uses one order.
- Plop stands on the name card beside the intro text. This fills the empty
  area at the left of Plop and saves about 100 px of height.
- The example link is a showcase, so it stays on one line. Its size
  follows the card width (`cqi`).
- Open question: on a 375 × 553 view, Copy prompt is below the first screen.
