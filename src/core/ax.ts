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
export function title(input: unknown, fallback: string) {
  return (
    (typeof input === "string" ? input : "")
      .normalize("NFC")
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .trim()
      .slice(0, 120) || fallback
  );
}
