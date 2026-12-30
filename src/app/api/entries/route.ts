import { after } from "next/server";
import { fromWebsite, invalid, preflight, readFields, withApiKey } from "@/lib/api";
import { createEntry, entriesByPersonalID } from "@/lib/db";
import { entrySchema } from "@/lib/entry";
import { notifyRepOfLead } from "@/lib/lead-notice";

export function POST(req: Request) {
  return fromWebsite(req, async () => {
    const { fields, error } = await readFields(req);
    if (error) return error;
    const parsed = entrySchema.safeParse(fields);
    if (!parsed.success) return invalid(parsed.error);
    const entry = createEntry(parsed.data);

    // Runs once the 201 has gone out, so the website never waits on a rep
    // lookup or on Klaviyo, and a failure in either cannot cost us the lead.
    after(() => notifyRepOfLead(entry));

    return { status: 201, body: { entry } };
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
