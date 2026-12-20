// A new Plop link is four generated names, for example
// `rayuka-kinato-sunaki-oneko`. The link is the only key to an unlisted
// Plop, so it must be hard to guess.
//
// Each name is three syllables. A syllable is a vowel, or one consonant and
// a vowel. Every syllable ends in a vowel and has at most one consonant, so
// each string comes from exactly one syllable sequence. The count is exact:
// 70 syllables give 70³ = 343,000 distinct names. The blocklist removes 0.3%
// of them, which leaves 18.4 bits for each name and 73.5 bits for four names.
const vowels = "aiueo";
export const syllables = [
  ...vowels,
  ..."kstnhmyrwgzdbp"
    .split("")
    .flatMap((c) => [...vowels].map((v) => c + v))
    .filter((s) => !["yi", "ye", "wi", "wu", "we"].includes(s)),
];

// Names that read as a slur or an insult in English or Japanese. A blocked
// name is drawn again.
const blocked = ["kike", "kuso", "nazi", "niga", "nige", "pedo", "rape"];

/** Gives a uniform random integer from 0 to `n - 1`, with no modulo bias. */
function pick(n: number) {
  const limit = 256 - (256 % n);
  const byte = new Uint8Array(1);
  do crypto.getRandomValues(byte);
  while (byte[0] >= limit);
  return byte[0] % n;
}

export function newName() {
  for (;;) {
    let name = "";
    for (let i = 0; i < 3; i++) name += syllables[pick(syllables.length)];
    if (!blocked.some((word) => name.includes(word))) return name;
  }
}

export function newSlug() {
  return [newName(), newName(), newName(), newName()].join("-");
}
