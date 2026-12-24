// Search for Agents: one keyword search over the public documents of a site.
// The caller supplies the text, so this file knows no product content.
export type Section = { title: string; url: string; text: string };

const documentation =
  "https://developers.cloudflare.com/ai-search/how-to/search-for-agents/";
/** The entries that tell an agent how to search the site. */
const advert = (origin: string) => ({
  instructions:
    "Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown.",
  // `{query}` is a literal placeholder. The agent replaces it.
  endpoint: `${origin}/.well-known/search?q={query}`,
  method: "GET",
  documentation,
});
export const searchMeta = (origin: string) =>
  Object.fromEntries(
    Object.entries(advert(origin)).map(([k, v]) => ["agent:" + k, v]),
  );
/** Adds the `agent:` block to the front matter of a Markdown document. */
export function withSearch(origin: string, markdown: string) {
  const block = `agent:\n${Object.entries(advert(origin))
    .map(([k, v]) => `  ${k}: ${JSON.stringify(v)}\n`)
    .join("")}`;
  return markdown.startsWith("---\n")
    ? markdown.replace("\n---\n", () => `\n${block}---\n`)
    : `---\n${block}---\n${markdown}`;
}

/** Splits a Markdown document at its `##` headings. */
export function sections(url: string, markdown: string): Section[] {
  const [intro, ...rest] = markdown
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .split(/^## /m);
  const name = intro.match(/^# (.+)/)?.[1] ?? url;
  return [
    { title: name, url, text: intro.replace(/^# .+\n/, "").trim() },
    ...rest.map((part) => {
      // A heading at the end of a document has no newline after it.
      const stop = part.indexOf("\n");
      const end = stop === -1 ? part.length : stop;
      return {
        title: `${name}: ${part.slice(0, end)}`,
        url,
        text: part.slice(end).trim(),
      };
    }),
  ];
}

const common = new Set(
  "a an and are as at be by can do does for from how i if in is it its me my of on or our so that the this to was we what when where which who why will with you your".split(
    " ",
  ),
);
// Cuts the usual endings, so "publishing" and "published" find "publish".
const words = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => !common.has(word))
    .map((word) =>
      word.length > 4 ? word.replace(/(?:ing|ed|es|s|e)$/, "") : word,
    );

/** Ranks the sections with BM25. A word in the title counts three times. */
export function search(all: Section[], query: string, max = 5) {
  const terms = [...new Set(words(query))].slice(0, 32);
  const docs = all.map((section) => {
    const { title, text } = section;
    return { section, list: words(`${title} ${title} ${title} ${text}`) };
  });
  const mean = docs.reduce((n, d) => n + d.list.length, 0) / docs.length;
  const scores = docs.map(() => 0);
  for (const term of terms) {
    const counts = docs.map((d) => d.list.filter((w) => w === term).length);
    const found = counts.filter(Boolean).length;
    const weight = Math.log(1 + (docs.length - found + 0.5) / (found + 0.5));
    counts.forEach((n, i) => {
      const size = 0.25 + 0.75 * (docs[i].list.length / mean);
      scores[i] += (weight * n * 2.2) / (n + 1.2 * size);
    });
  }
  return docs
    .map(({ section }, i) => ({ section, score: scores[i] }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map(({ section }) => section);
}

/**
 * The answer as Markdown. It does not repeat the query. A link could
 * otherwise put the text of a stranger in a document from this site.
 */
export const searchResults = (found: Section[], fallback: string) =>
  new Response(
    `# Search results\n\n${
      found
        .map(
          ({ title, url, text }) =>
            `## ${title}\n\nSource: ${url}\n\n${text.replace(/^#/gm, "###")}\n`,
        )
        .join("\n---\n\n") || fallback + "\n"
    }`,
    {
      headers: {
        "Content-Type": "text/markdown;charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    },
  );
