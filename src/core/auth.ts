export async function hash(value: string | Uint8Array) {
  const bytes =
    typeof value === "string" ? new TextEncoder().encode(value) : value;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export function matches(a: string, b: string) {
  const encoder = new TextEncoder();
  return (
    a.length === b.length &&
    crypto.subtle.timingSafeEqual(encoder.encode(a), encoder.encode(b))
  );
}
