// ABOUTME: Holds the limits of a Free Plop and the JSON error that every
// ABOUTME: API failure sends.
export const limits = {
  inline_bytes: 30720,
  version_bytes: 20 * 1024 * 1024,
  upload_hours: 24,
  files: 100,
  versions: 10,
  hours: 72,
  max_days: 30,
  creates_per_hour: 10,
  writes_per_hour: 60,
  staged_files: 200,
  staged_bytes: 40 * 1024 * 1024,
};
export type Limits = typeof limits;
/** The limits with Pro coverage. The other limits stay the same. */
export const proLimits: Limits = {
  ...limits,
  version_bytes: 100 * 1024 * 1024,
  versions: 50,
  staged_bytes: 120 * 1024 * 1024,
};
export const noStoreJson = (body: unknown, status?: number) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export function error(
  status: number,
  code: string,
  message: string,
  next_action = "Check the request against the skill and try again.",
) {
  return noStoreJson(
    { code, message, next_action, docs_url: "/SKILL.md" },
    status,
  );
}
export const missing = () => error(404, "not_found", "Resource unavailable.");
/**
 * Cleans a title. The storage keeps UTF-8, which changes one half of a
 * character. The link card draws the title as XML, which refuses two
 * characters. The title has at most 120 characters and does not divide one.
 */
const cleanTitle = (text: string) => {
  const cut = text
    .normalize("NFC")
    .toWellFormed()
    .replace(/[\p{Cc}\p{Cf}\ufffe\uffff]/gu, " ")
    .trim()
    .slice(0, 120);
  // The cut can divide a character, and it can leave a space at the end.
  const name = /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
  return name.trimEnd();
};
/** Gives the cleaned title, or the cleaned fallback when there is no text. */
export function title(input: unknown, fallback: string) {
  return (
    cleanTitle(typeof input === "string" ? input : "") || cleanTitle(fallback)
  );
}
