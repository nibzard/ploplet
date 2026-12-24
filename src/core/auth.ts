const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
export async function hash(value: string | Uint8Array) {
  const bytes =
    typeof value === "string" ? new TextEncoder().encode(value) : value;
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}
/**
 * HMAC-SHA-256 with the Worker secret. Values that a client must not
 * compute from its own input, such as the write token, use this.
 */
export async function hmac(secret: string, value: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
export function matches(a: string, b: string) {
  const encoder = new TextEncoder();
  return (
    a.length === b.length &&
    crypto.subtle.timingSafeEqual(encoder.encode(a), encoder.encode(b))
  );
}
/**
 * Gives the rate-limit key for an address. One IPv6 /64 network is one
 * key, because a single host often controls all of it.
 */
export function network(ip: string) {
  if (!ip.includes(":") || /^::ffff:[\d.]+$/i.test(ip))
    return ip.replace(/^::ffff:/i, "");
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  // An address with more than eight groups is not IPv6, so it is its own key.
  if (left.length + right.length > 8) return ip;
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  return (
    groups
      .slice(0, 4)
      .map((g) => (parseInt(g || "0", 16) || 0).toString(16))
      .join(":") + "::/64"
  );
}
