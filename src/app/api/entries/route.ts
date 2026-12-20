import { fromWebsite, invalid, preflight, readFields, withApiKey } from "@/lib/api";
import { createEntry, entriesByPersonalID } from "@/lib/db";
import { entrySchema } from "@/lib/entry";

export function POST(req: Request) {
  return fromWebsite(req, async () => {
    const { fields, error } = await readFields(req);
    if (error) return error;
    const parsed = entrySchema.safeParse(fields);
    if (!parsed.success) return invalid(parsed.error);
    return { status: 201, body: { entry: createEntry(parsed.data) } };
  });
}

export function GET(req: Request) {
  return withApiKey(req, () => {
    const personalID = new URL(req.url).searchParams.get("personalID")?.trim();
    if (!personalID) return { status: 400, body: { error: "personalID query parameter is required" } };
    const entries = entriesByPersonalID(personalID);
    return { status: 200, body: { personalID, count: entries.length, entries } };
  });
}

export const OPTIONS = preflight;
