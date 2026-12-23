// The seal: a vermilion stamp that holds the kana of a link. Product-neutral.
//
// A link name is three syllables, and each syllable is one kana sound. A
// four-name link fills a grid of four columns and three rows. Read it like
// a real seal: columns from right to left, each from top to bottom. Every
// link has its own seal, so a reader can match a seal to a link.
//
// The glyphs are outlines from Noto Sans JP (SIL Open Font License, see
// kana-OFL.txt), so a seal needs no Japanese font on the reader's device.
// Kana are a visual element only. Text on the page stays in English.
import glyphs from "./kana.json";

const outlines = glyphs as Record<string, string>;

/** Splits a name into syllables: a vowel, or one consonant and a vowel. */
export const syllablesOf = (name: string) =>
  name.match(/[^aiueo]?[aiueo]/g) ?? [];

/** True when every name of the slug maps to kana (at most 4 names of 4 syllables). */
export const sealable = (slug: string) => {
  const names = slug.split("-");
  return (
    names.length >= 1 &&
    names.length <= 4 &&
    names.every((name) => {
      const parts = syllablesOf(name);
      return (
        parts.length >= 1 &&
        parts.length <= 4 &&
        parts.join("") === name &&
        parts.every((s) => s in outlines)
      );
    })
  );
};

const cell = 100;
const pad = 34;

/** Grid columns, right to left. Each column is a list of glyph keys. A seal
 * without a label is decoration, so screen readers skip it. */
function seal(columns: string[][], label: string, className = "seal") {
  const rows = Math.max(...columns.map((c) => c.length));
  const width = columns.length * cell + pad * 2;
  const height = rows * cell + pad * 2;
  const marks = columns
    .flatMap((column, j) =>
      column.map((key, i) => {
        const x = pad + (columns.length - 1 - j) * cell;
        const y = pad + i * cell;
        return `<path transform="translate(${x + 2} ${y + 2}) scale(.096)" d="${outlines[key]}"/>`;
      }),
    )
    .join("");
  // Ink texture: a slight wobble on every edge and fine specks where the
  // stamp missed the paper. The filter is the same in every seal.
  const ink = `<filter id="ink" x="-2%" y="-2%" width="104%" height="104%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="7" result="w"/><feDisplacementMap in="SourceGraphic" in2="w" scale="5" result="d"/><feTurbulence type="fractalNoise" baseFrequency=".9" seed="3"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 22 -15"/><feComposite in="d" operator="out"/></filter>`;
  return `<svg class="${className}" viewBox="0 0 ${width} ${height}" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}><defs>${ink}</defs><g filter="url(#ink)"><rect width="${width}" height="${height}" rx="26" fill="var(--seal,#C8361B)"/><rect x="13" y="13" width="${width - 26}" height="${height - 26}" rx="14" fill="none" stroke="var(--seal-ink,#F4EFE6)" stroke-width="5"/><g fill="var(--seal-ink,#F4EFE6)">${marks}</g></g></svg>`;
}

/** The seal of a link, for example `rayuka-kinato-sunaki-oneko`. */
export const linkSeal = (slug: string, className?: string) =>
  sealable(slug)
    ? seal(
        slug.split("-").map(syllablesOf),
        "Seal of the link " + slug,
        className,
      )
    : "";

/** The product mark: a seal that spells the product name in kana. */
export const markSeal = (columns: string[][], label: string) =>
  seal(columns, label, "mark");

/** The mark as a standalone SVG file, for the favicon. */
export const markFile = (columns: string[][]) =>
  seal(columns, "", "").replace(
    "<svg ",
    '<svg xmlns="http://www.w3.org/2000/svg" ',
  );
