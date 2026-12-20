import { entriesByPersonalID } from "@/lib/db";
import { withMember } from "@/lib/shopify-proxy";

/**
 * The signed-in member's own entries, newest first.
 *
 * Reached from the storefront as <shop>/apps/crm/entries. Nothing in the
 * request says whose entries these are: the personal ID comes from the
 * customer Shopify names in the signed proxy request.
 *
 * The answer has the same shape as GET /api/entries, so the two stay
 * interchangeable.
 */
export function GET(req: Request) {
  return withMember(req, (personalID) => {
    const entries = entriesByPersonalID(personalID);
    return { status: 200, body: { personalID, count: entries.length, entries } };
  });
}
