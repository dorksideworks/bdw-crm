import "server-only";
import { createHmac } from "node:crypto";
import type { Reply } from "./api";
import { allow, clientIp } from "./rate-limit";
import { safeEqual } from "./safe-equal";

/**
 * Lets a signed-in member read and edit their own entries from the storefront,
 * through a Shopify app proxy.
 *
 * The storefront calls a path on the shop's own domain, say
 * https://bodywise.com/apps/crm/entries. Shopify's servers — not the visitor's
 * browser — forward that to this app, adding `signature`, `shop`, `timestamp`,
 * `path_prefix` and `logged_in_customer_id` to the query string. So:
 *
 *   - the API key never goes near a browser, where it would be public;
 *   - the browser never says whose entries it wants. The personal ID is looked
 *     up here from the customer Shopify names, so a member cannot reach another
 *     member's entries by changing a request. Rep IDs travel in public share
 *     links, so trusting a client-supplied one would expose everybody.
 */

/** Where the member's personal ID lives on the Shopify customer. */
const METAFIELD = { namespace: "data", key: "commissionEngineCustomer" };

/**
 * Shopify's own reference implementation allows 90 seconds either way. The
 * server's clock therefore has to be right; a machine drifting further than
 * this will refuse every request, and the log line below says so.
 */
const MAX_SKEW_SECONDS = 90;

/** Per member, per minute. Generous: this is a person clicking, not a server. */
const REQUESTS_PER_MINUTE = 120;

/** Saves an Admin API call on every click of the same member. */
const LOOKUP_TTL_MS = 60_000;
const lookups = new Map<string, { personalID: string | null; at: number }>();

/**
 * Shopify adds exactly one of each. A visitor can put anything in the
 * storefront URL and Shopify will sign it, so a second copy of one of these
 * would otherwise let a visitor choose which value this app reads — and
 * `logged_in_customer_id` decides whose entries are returned.
 */
const ONCE_ONLY = ["logged_in_customer_id", "path_prefix", "shop", "timestamp"] as const;

const env = (name: string) => (process.env[name] ?? "").trim();

const reply = ({ status, body }: Reply) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const isProxyConfigured = () =>
  env("SHOPIFY_APP_SECRET").length > 0 &&
  env("SHOPIFY_SHOP").length > 0 &&
  (env("SHOPIFY_ADMIN_TOKEN").length > 0 || env("SHOPIFY_CLIENT_ID").length > 0);

/** Renewed this long before Shopify would expire it. */
const TOKEN_MARGIN_MS = 5 * 60_000;
let issued: { token: string; expiresAt: number } | null = null;
let pending: Promise<string> | null = null;

async function requestToken(): Promise<string> {
  const res = await fetch(`https://${env("SHOPIFY_SHOP")}/admin/oauth/access_token`, {
    method: "POST",
    cache: "no-store",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: env("SHOPIFY_CLIENT_ID"),
      client_secret: env("SHOPIFY_APP_SECRET"),
    }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || typeof data?.access_token !== "string")
    throw new Error(`Shopify refused a token: ${res.status} ${data?.error ?? ""}`);
  issued = { token: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 0) * 1000 };
  return issued.token;
}

/**
 * A fixed SHOPIFY_ADMIN_TOKEN wins when there is one. Dev Dashboard apps have
 * none, only tokens lasting 24 hours, so those are requested and renewed here.
 */
async function adminToken(): Promise<string> {
  const fixed = env("SHOPIFY_ADMIN_TOKEN");
  if (fixed) return fixed;
  if (issued && Date.now() < issued.expiresAt - TOKEN_MARGIN_MS) return issued.token;
  // Simultaneous callers share one request.
  pending ??= requestToken().finally(() => {
    pending = null;
  });
  return pending;
}

/**
 * Shopify's recipe: drop `signature`, format what is left as name=value using
 * decoded values, sort those whole entries by byte order, join them with
 * nothing in between, and HMAC the result with the app's client secret.
 *
 * Two details that are easy to get wrong, and both change the answer: the sort
 * is over the finished `name=value` entries rather than the names alone
 * (`a-b=2` sorts before `a=1`, because `-` precedes `=`), and a name that
 * appears more than once contributes its values joined by commas, in the order
 * they arrived.
 */
export function signatureMatches(url: URL): boolean {
  const given = url.searchParams.get("signature");
  if (!given) return false;

  // Only the exact lowercase name is dropped; a parameter called "Signature"
  // is somebody else's and stays in the signed string.
  const names = [...new Set(url.searchParams.keys())].filter((n) => n !== "signature");
  const entries = names.map((n) => `${n}=${url.searchParams.getAll(n).join(",")}`);
  entries.sort((a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));

  const message = entries.join("");
  for (const key of [env("SHOPIFY_APP_SECRET"), env("SHOPIFY_APP_SECRET_PREVIOUS")]) {
    // The new secret is tried first, so a rotation can be finished without a
    // gap: set the new one, keep the old in _PREVIOUS, then clear _PREVIOUS.
    if (key && safeEqual(given, createHmac("sha256", key).update(message).digest("hex"))) return true;
  }
  return false;
}

/** None of Shopify's own parameters may be sent twice. */
export const shopifyParamsAppearOnce = (url: URL) =>
  ONCE_ONLY.every((name) => url.searchParams.getAll(name).length <= 1);

function clockIsClose(url: URL): boolean {
  const stamp = url.searchParams.get("timestamp") ?? "";
  if (!/^\d+$/.test(stamp)) return false;
  return Math.abs(Date.now() / 1000 - Number(stamp)) <= MAX_SKEW_SECONDS;
}

/** The member's personal ID, read from their Shopify customer record. */
async function personalIDOf(customerID: string): Promise<string | null> {
  const cached = lookups.get(customerID);
  if (cached && Date.now() - cached.at < LOOKUP_TTL_MS) return cached.personalID;

  const version = env("SHOPIFY_API_VERSION") || "2026-10";
  const ask = async () =>
    fetch(`https://${env("SHOPIFY_SHOP")}/admin/api/${version}/graphql.json`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await adminToken() },
      body: JSON.stringify({
        query: `query($id: ID!, $namespace: String!, $key: String!) {
          customer(id: $id) { metafield(namespace: $namespace, key: $key) { value } }
        }`,
        variables: { id: `gid://shopify/Customer/${customerID}`, ...METAFIELD },
      }),
    });

  let res = await ask();
  if (res.status === 401 && issued) {
    // Revoked early, for example by reinstalling the app. Try once with a new one.
    issued = null;
    res = await ask();
  }

  if (!res.ok) throw new Error(`Admin API answered ${res.status}`);
  const data = await res.json();
  if (data?.errors) throw new Error(`Admin API: ${JSON.stringify(data.errors).slice(0, 200)}`);

  let personalID: string | null = null;
  const raw = data?.data?.customer?.metafield?.value;
  if (typeof raw === "string") {
    try {
      const found = JSON.parse(raw)?.personalId;
      // Numbers are accepted because the metafield is free-form JSON, but the
      // value is kept exactly as written: the API matches it case-sensitively.
      if (typeof found === "string" || typeof found === "number") personalID = String(found).trim() || null;
    } catch {
      personalID = null;
    }
  }

  lookups.set(customerID, { personalID, at: Date.now() });
  return personalID;
}

const NOT_FROM_SHOP: Reply = { status: 401, body: { error: "This request did not come from the shop" } };

/**
 * For storefront calls arriving through the app proxy. The handler is given the
 * personal ID of whoever is signed in, and can be reached no other way.
 */
export async function withMember(req: Request, handler: (personalID: string) => Reply | Promise<Reply>) {
  if (!isProxyConfigured())
    return reply({ status: 503, body: { error: "The storefront connection is not set up on the server" } });

  const url = new URL(req.url);

  if (!signatureMatches(url) || !shopifyParamsAppearOnce(url)) {
    // Only unsigned traffic is rate limited, so a busy shop is never shut out.
    if (!allow(`proxy:${clientIp(req.headers)}`, REQUESTS_PER_MINUTE, 60_000))
      return reply({ status: 429, body: { error: "Too many requests, try again in a minute" } });
    return reply(NOT_FROM_SHOP);
  }

  if (!clockIsClose(url)) {
    // Signed, so this is genuinely from Shopify: the clock is the suspect.
    console.error(
      `App proxy: signature is good but the timestamp is more than ${MAX_SKEW_SECONDS}s out. ` +
        `Check this server's clock.`,
    );
    return reply(NOT_FROM_SHOP);
  }

  // Compared exactly, which is stricter than matching the myshopify pattern.
  if ((url.searchParams.get("shop") ?? "").toLowerCase() !== env("SHOPIFY_SHOP").toLowerCase())
    return reply(NOT_FROM_SHOP);

  // Shopify leaves this empty when nobody is signed in. It is Shopify's own
  // word for who the visitor is, which is what makes the rest safe.
  const customerID = (url.searchParams.get("logged_in_customer_id") ?? "").trim();
  if (!/^\d+$/.test(customerID))
    return reply({ status: 401, body: { error: "Sign in to see your entries" } });

  if (!allow(`member:${customerID}`, REQUESTS_PER_MINUTE, 60_000))
    return reply({ status: 429, body: { error: "Too many requests, try again in a minute" } });

  try {
    const personalID = await personalIDOf(customerID);
    if (!personalID) return reply({ status: 403, body: { error: "This account has no personal ID yet" } });
    return reply(await handler(personalID));
  } catch (err) {
    console.error("App proxy error", err);
    return reply({ status: 500, body: { error: "Something went wrong" } });
  }
}
