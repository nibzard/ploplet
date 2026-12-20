# Viewer links

Reviewed 2026-12-14. Revised 2026-12-20.

## Current format: four generated names

A new Plop gets a link such as `/rayuka-kinato-sunaki-oneko`. [links.ts](../src/core/links.ts) makes the names when the Worker creates the Plop. There is no list and no library.

- A name is three syllables. A syllable is a vowel, or one consonant and a vowel: 5 vowels, plus 14 consonants × 5 vowels, minus `yi`, `ye`, `wi`, `wu` and `we`. That gives 70 syllables.
- Every syllable ends in a vowel and has at most one consonant, so each name comes from exactly one syllable sequence. A script counted all 70³ = 343,000 names and found no repeats.
- A blocklist removes 979 names (0.3%) that contain a slur or an insult. That leaves 342,021 names: 18.4 bits for each name, 73.5 bits for four names.
- The Worker picks each syllable with `crypto.getRandomValues` and rejection sampling, so it has no modulo bias.

### Guessing and collisions

Assume an attacker who tries 1,000 random links each second for a year (3.15 × 10¹⁰ tries) while 1,000,000 Plops are live. The expected number of Plops found is 3.15 × 10¹⁰ × 10⁶ / 2^73.5 ≈ 2 × 10⁻⁶. Plops also expire after 72 hours.

The chance that two of 1,000,000 links match is about 4 × 10⁻¹¹. The unique index on `plops.slug` rejects a match. The publish request then returns `409 concurrent`, and a retry with the same `retry_key` draws a new link.

### Why not a fixed list

A list of 65,536 names gives 64 bits for four names and adds about 450 KiB to the Worker. Generation gives 73.5 bits with a few lines of code. A list lets a person review every name. A blocklist covers that need.

## Earlier formats

- `/<name>-<token>`: one of 32 names from [Fenrin 0.2.1](https://github.com/nibzard/fenrin/tree/21c5c243756a9160b142280ef476071a3b854a92), then 16 random bytes as unpadded base64url.
- `/p/<id>`: the first format.

On 2026-12-20 the Worker dropped both formats. Ploplet is in development, so it keeps no code for old links.

## Open questions

- The [shared contract](../../letware/spec.md#recipient-links) still specifies `/<name>-<token>` for unlisted items. It needs an update to match this format.
- The contract reserves one-name paths such as `/mikaro` for public items. A four-name link cannot clash with them.
