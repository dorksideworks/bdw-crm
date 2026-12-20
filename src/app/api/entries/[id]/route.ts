import { invalid, readFields, withApiKey } from "@/lib/api";
import { updateEntry } from "@/lib/db";
import { entryUpdateSchema } from "@/lib/entry";

type Context = { params: Promise<{ id: string }> };

/** Changes only the fields that are sent. */
export function PATCH(req: Request, { params }: Context) {
  return withApiKey(req, async () => {
    const id = Number((await params).id);
    if (!Number.isSafeInteger(id) || id < 1)
      return { status: 400, body: { error: "Entry id must be a positive whole number" } };

    const { fields, error } = await readFields(req);
    if (error) return error;

    const known = Object.keys(entryUpdateSchema.shape);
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

    const parsed = entryUpdateSchema.safeParse(fields);
    if (!parsed.success) return invalid(parsed.error);

    const entry = updateEntry(id, parsed.data);
    return entry ? { status: 200, body: { entry } } : { status: 404, body: { error: "Entry not found" } };
  });
}
