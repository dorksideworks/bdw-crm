import "server-only";
import { cacheRep, repFromCache, type CachedRep } from "./db";

/**
 * Turns the `personalID` on an entry into the rep it belongs to.
 *
 * An entry only ever carries the ID, because that is all the storefront knows:
 * it comes from a `?rep=` share link or the visitor's localStorage. Nothing in
 * the browser knows the rep's email address, and nothing in the browser should
 * — rep IDs travel through public share links, so an address reachable from one
 * would be an address reachable by anybody.
 *
 * Two places can answer, tried in this order:
 *
 *   1. The ByDesign intranet, which exists for exactly this question.
 *   2. Shopify's customer search, as a fallback for when the intranet is down.
 *
 * Shopify cannot be asked directly — `metafields.data.commissionEngineCustomer`
 * is not a searchable field, and the ID lives inside a JSON blob rather than in
 * a field of its own. But its plain customer search does index that blob, so a
 * quoted search narrows the store to a handful of candidates and the exact
 * match is then made here. That last step is not optional: a number that is one
 * rep's `personalId` is somebody else's `uplineId`, and the search returns both.
 */

export type Rep = {
  personalID: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
};

/** How long a looked-up address is reused before asking again. */
const FRESH_MS = 24 * 60 * 60 * 1000;

/** Neither lookup is allowed to hold up a reply for long. */
const TIMEOUT_MS = 8_000;

const env = (name: string) => (process.env[name] ?? "").trim();

const INTRANET_URL = () =>
  env("REP_LOOKUP_URL") || "https://bwintranet.net/shopify/send-leads-email.php";

/**
 * The intranet puts a stray `<` in front of its JSON — `JSON.parse` throws on
 * the response as it arrives. Reading from the first brace costs nothing and
 * keeps working once that is fixed at the source.
 */
function parseLoose(text: string): unknown {
  const start = text.indexOf("{");
  if (start < 0) return null;
  try {
    return JSON.parse(text.slice(start));
  } catch {
    return null;
  }
}

function asEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim();
  // Deliberately loose: the address is going to Klaviyo, which does its own
  // validation and rejects what it cannot send to. This only rules out the
  // obviously-not-an-address, so a stray "null" or "" is not treated as a rep.
  return email.length > 3 && email.length <= 254 && /^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(email)
    ? email
    : null;
}

async function post(url: string, headers: HeadersInit, body: unknown): Promise<Response> {
  return fetch(url, {
    method: "POST",
    cache: "no-store",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** The intranet's own answer. Returns an address or nothing; never throws. */
async function fromIntranet(personalID: string): Promise<Rep | null> {
  const url = INTRANET_URL();
  if (!url) return null;

  try {
    const res = await post(
      url,
      { "Content-Type": "application/json", "X-API-Key": env("REP_LOOKUP_KEY") },
      { RepDID: personalID },
    );

    // 404 is its "no such rep", which is an answer rather than a failure.
    if (res.status === 404) return null;
    if (!res.ok) {
      console.error(`Rep lookup: intranet answered ${res.status} for ${personalID}`);
      return null;
    }

    const body = parseLoose(await res.text()) as { Email?: unknown } | null;
    const email = asEmail(body?.Email);
    return email ? { personalID, email, firstName: null, lastName: null } : null;
  } catch (err) {
    console.error("Rep lookup: intranet unreachable", err);
    return null;
  }
}

/** Shopify's customer search, narrowed here to an exact personalId match. */
async function fromShopify(personalID: string): Promise<Rep | null> {
  const shop = env("SHOPIFY_SHOP");
  const token = env("SHOPIFY_ADMIN_TOKEN");
  if (!shop || !token) return null;

  const version = env("SHOPIFY_API_VERSION") || "2026-10";
  try {
    const res = await post(
      `https://${shop}/admin/api/${version}/graphql.json`,
      { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
      {
        query: `query($q: String!) {
          customers(first: 50, query: $q) {
            nodes {
              firstName
              lastName
              defaultEmailAddress { emailAddress }
              metafield(namespace: "data", key: "commissionEngineCustomer") { value }
            }
          }
        }`,
        // Quoted: unquoted matches prefixes, so 11801 also returns 1180107.
        variables: { q: `"${personalID.replace(/"/g, "")}"` },
      },
    );

    if (!res.ok) {
      console.error(`Rep lookup: Admin API answered ${res.status} for ${personalID}`);
      return null;
    }

    const data = await res.json();
    if (data?.errors) {
      console.error(`Rep lookup: Admin API: ${JSON.stringify(data.errors).slice(0, 200)}`);
      return null;
    }

    type Node = {
      firstName: string | null;
      lastName: string | null;
      defaultEmailAddress: { emailAddress: string | null } | null;
      metafield: { value: string | null } | null;
    };

    for (const node of (data?.data?.customers?.nodes ?? []) as Node[]) {
      let personalId: unknown = null;
      try {
        personalId = JSON.parse(node.metafield?.value ?? "{}")?.personalId;
      } catch {
        continue;
      }
      if (String(personalId ?? "") !== personalID) continue;

      const email = asEmail(node.defaultEmailAddress?.emailAddress);
      if (!email) continue;
      return { personalID, email, firstName: node.firstName, lastName: node.lastName };
    }
    return null;
  } catch (err) {
    console.error("Rep lookup: Admin API unreachable", err);
    return null;
  }
}

const asRep = (row: CachedRep): Rep => ({
  personalID: row.personalID,
  email: row.email,
  firstName: row.firstName,
  lastName: row.lastName,
});

/**
 * The rep an entry belongs to, or null if nobody can say who that is.
 *
 * A stale cached address beats no address: a rep whose details have not changed
 * in months should still hear about a lead while a lookup is briefly down.
 */
export async function repFor(personalID: string): Promise<Rep | null> {
  const id = personalID.trim();
  if (!id) return null;

  const cached = repFromCache(id);
  if (cached && Date.now() - Date.parse(cached.checkedAt) < FRESH_MS) return asRep(cached);

  const found = (await fromIntranet(id)) ?? (await fromShopify(id));
  if (found) {
    // Shopify knows the rep's name and the intranet does not, so a name once
    // learned is kept rather than overwritten with nothing.
    cacheRep({
      ...found,
      firstName: found.firstName ?? cached?.firstName ?? null,
      lastName: found.lastName ?? cached?.lastName ?? null,
    });
    return { ...found, firstName: found.firstName ?? cached?.firstName ?? null };
  }

  if (cached) {
    console.error(`Rep lookup: falling back to the cached address for ${id}`);
    return asRep(cached);
  }
  return null;
}
