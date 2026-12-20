import { invalid, readFields } from "@/lib/api";
import { entryById, updateEntry } from "@/lib/db";
import { entryUpdateSchema } from "@/lib/entry";
import { withMember } from "@/lib/shopify-proxy";

/**
 * Changes one of the signed-in member's own entries.
 *
 * POST and PATCH both work. POST is there because Shopify app proxies forward
 * it dependably, while PATCH through a proxy is less certain; the storefront
 * section picks one in its settings.
 */

/**
 * The four fields a member may change. `personalID` is deliberately missing: a
 * member must not be able to hand an entry to someone else or take one, and
 * `message` is what the visitor wrote, so it is left alone.
 */
const memberFields = entryUpdateSchema.pick({
  fullName: true,
  emailAddress: true,
  contactNumber: true,
  status: true,
});

type Context = { params: Promise<{ id: string }> };

function handle(req: Request, { params }: Context) {
  return withMember(req, async (personalID) => {
    const id = Number((await params).id);
    if (!Number.isSafeInteger(id) || id < 1)
      return { status: 400, body: { error: "Entry id must be a positive whole number" } };

    const { fields, error } = await readFields(req);
    if (error) return error;

    const known = Object.keys(memberFields.shape);
    const unknown = Object.keys(fields).filter((key) => !known.includes(key));
    // A misspelled field would otherwise look like a successful update.
    if (unknown.length > 0 || Object.keys(fields).length === 0)
      return {
        status: 400,
        body: {
          error: unknown.length > 0 ? `Unknown field: ${unknown.join(", ")}` : "Send at least one field to update",
          allowedFields: known,
        },
      };

    const parsed = memberFields.safeParse(fields);
    if (!parsed.success) return invalid(parsed.error);

    // The ownership check. "Not found" rather than "not allowed", so that this
    // cannot be used to discover which entry ids exist.
    const existing = entryById(id);
    if (!existing || existing.personalID !== personalID)
      return { status: 404, body: { error: "Entry not found" } };

    const entry = updateEntry(id, parsed.data);
    return entry ? { status: 200, body: { entry } } : { status: 404, body: { error: "Entry not found" } };
  });
}

export const POST = handle;
export const PATCH = handle;
