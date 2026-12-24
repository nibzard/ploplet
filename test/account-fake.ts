// ABOUTME: A stand-in for the account Worker in the Worker tests. A test sets
// ABOUTME: the plan of an account through the same binding that the Worker uses.
// Each test file of a run shares this stand-in and its memory. A sign-in code
// works once, so use an account name that no other test file uses.

/** A plan of the stand-in: a contract state, or a condition of a test. */
export type Plan =
  | "free"
  | "pending"
  | "active"
  | "unknown"
  | "down"
  | "revoked"
  /** The Worker refuses each call. */
  | "nobilling"
  /** The plan is Free, and paid checkout is closed. */
  | "closed";

/** The product token that the tests put in the binding `ACCOUNT_TOKEN`. */
export const token = "test-product-token";

const all = ["publish", "update", "status", "extend", "delete", "export"];
// Polar gives amounts in cents.
const prices = [
  {
    price: "annual",
    product: "pro",
    amount: 5900,
    currency: "usd",
    interval: "year",
  },
  {
    price: "monthly",
    product: "pro",
    amount: 900,
    currency: "usd",
    interval: "month",
  },
];
const plans = new Map<string, Plan>();
/** Fields of a plan that a test sets, such as its start, its end and its history. */
const details = new Map<string, object>();
/** The accounts that have an open checkout. */
const checking = new Set<string>();
/** The calls that hang, each one for one account only: `call:account`. */
const hangs = new Set<string>();
const used = new Set<string>();

const pack = (value: object) =>
  btoa(JSON.stringify(value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const unpack = (value: string) =>
  JSON.parse(
    atob(value.slice(4).replaceAll("-", "+").replaceAll("_", "/")),
  ) as { a: string; o?: string[] };
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** An agent credential of an account. `ops` limits its operations. */
export const agent = (a: string, ops?: string[]) =>
  "lwa_" + pack({ a, ...(ops && { o: ops }) });
/** The sign-in code that the account Worker gives to a browser. */
export const code = (a: string) => "lwc_" + pack({ a });
/** The session token that the stand-in gives to that browser. */
export const session = (a: string) => "lws_" + pack({ a });

/** Answers like the account Worker does. */
export async function fake(request: Request): Promise<Response> {
  const call = new URL(request.url).pathname.slice(4);
  const body = (await request.json().catch(() => ({}))) as Record<
    string,
    string
  >;
  if (call === "__plan") {
    plans.set(body.account, body.plan as Plan);
    details.set(body.account, (body.details as unknown as object) ?? {});
    checking.delete(body.account);
    return json({});
  }
  if (call === "__hang") {
    // An empty call lets every call answer again.
    if (body.call) hangs.add(body.call + ":" + (body.account ?? ""));
    else hangs.clear();
    return json({});
  }
  if (request.headers.get("Authorization") !== "Bearer " + token)
    return json({ code: "unknown_product" }, 401);
  let who: { a: string; o?: string[] };
  try {
    who =
      (body.token ?? body.code ?? body.session)
        ? unpack(body.token ?? body.code ?? (body.session as string))
        : { a: body.account };
  } catch {
    return json({ code: "invalid_credential" }, 401);
  }
  // A hang is for one account, so that the tests of other accounts run on.
  if (hangs.has(call + ":" + who.a))
    return new Promise(() => {
      /* The call never answers. */
    });
  const { a, o } = who;
  const set = plans.get(a);
  const state = () => (set === undefined || set === "closed" ? "free" : set);
  const open = (id: string) => "https://polar.test/checkout/" + id;
  const plan = () => ({
    state: state(),
    price: state() === "active" ? "annual" : null,
    start: null,
    end: null,
    renew: true,
    revision: 1,
    checked_at: Date.now(),
    history: [],
    ...details.get(a),
  });
  if (state() === "down") return json({ code: "unavailable" }, 503);
  switch (call) {
    case "token":
      // A code of a sign-in works once.
      if (!body.code || used.has(body.code))
        return json({ code: "invalid_code" }, 400);
      used.add(body.code);
      return json({
        account: a,
        session: "lws_" + pack({ a }),
        email: a + "@example.test",
      });
    case "session":
      return state() === "revoked"
        ? json({ code: "revoked" }, 401)
        : json({ account: a, email: a + "@example.test" });
    case "session/end":
      return json({ ended: true });
    case "agent":
      return json({ account: a, ops: o ?? all, resources: ["*"] });
    case "coverage":
      return json({ plan: plan(), prices });
    case "checkout":
      // Like the account Worker: a price that is not on sale is a bad request,
      // and an open checkout gives its link again.
      return set === "closed"
        ? json({ code: "provider_unavailable" }, 503)
        : !prices.some((p) => p.price === body.price)
          ? json({ code: "unknown_price" }, 400)
          : state() === "active"
            ? json({ code: "already_active" }, 409)
            : checking.has(a)
              ? json({ code: "checkout_open", url: open(a) }, 409)
              : (checking.add(a),
                json({ url: open(a), expires_at: Date.now() + 86400000 }));
    case "portal":
      return state() === "free"
        ? json({ code: "no_customer" }, 409)
        : json({ url: "https://polar.test/portal/" + a });
    case "cancel":
    case "resume":
      return state() === "free"
        ? json({ code: "not_active" }, 409)
        : json({ plan: plan() });
  }
  return json({ code: "unknown_call" }, 404);
}
