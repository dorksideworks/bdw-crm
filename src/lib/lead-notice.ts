import "server-only";
import { isKlaviyoConfigured, trackEvent } from "./klaviyo";
import { repFor } from "./reps";
import type { Entry } from "./entry";

/**
 * Tells a rep, through Klaviyo, that a lead has been filed under their ID.
 *
 * Called after the entry is already saved and after the reply has gone out, so
 * nothing here can cost somebody their lead. Every failure is logged and
 * swallowed: a rep who misses a notification still has the lead waiting in the
 * dashboard, which is the thing that actually matters.
 */

const env = (name: string) => (process.env[name] ?? "").trim();

/** Where the email sends them to read it. */
const DASHBOARD_URL = () => env("LEAD_NOTICE_URL") || "https://bodywise.com/pages/client-crm";

const METRIC = () => env("KLAVIYO_METRIC") || "New CRM Lead";

export async function notifyRepOfLead(entry: Entry): Promise<void> {
  if (!isKlaviyoConfigured()) return;

  /*
   * A safety catch for going live: set LEAD_NOTICE_ONLY_REP to one personal ID
   * and no other rep can be mailed, whatever lands in the CRM. Clear it to let
   * everybody through. Comma-separated for a small pilot group.
   */
  const only = env("LEAD_NOTICE_ONLY_REP");
  if (only) {
    const allowed = only.split(",").map((id) => id.trim()).filter(Boolean);
    if (!allowed.includes(entry.personalID)) {
      console.info(`Lead notice: skipped ${entry.personalID} (LEAD_NOTICE_ONLY_REP is set)`);
      return;
    }
  }

  try {
    const rep = await repFor(entry.personalID);
    if (!rep) {
      console.error(`Lead notice: no email found for rep ${entry.personalID}, entry ${entry.id}`);
      return;
    }

    await trackEvent({
      metric: METRIC(),
      email: rep.email,
      // One notice per entry. A retry, or a second run after a restart, is
      // discarded by Klaviyo rather than mailing the rep twice.
      uniqueID: `crm-lead-${entry.id}`,
      properties: {
        lead_name: entry.fullName,
        lead_email: entry.emailAddress,
        lead_phone: entry.contactNumber,
        lead_message: entry.message ?? "",
        lead_created_at: entry.createdAt,
        entry_id: entry.id,
        personal_id: entry.personalID,
        rep_first_name: rep.firstName ?? "",
        dashboard_url: DASHBOARD_URL(),
      },
    });

    console.info(`Lead notice: sent for entry ${entry.id} to rep ${entry.personalID}`);
  } catch (err) {
    // Deliberately not rethrown. The caller is running after the response.
    console.error(`Lead notice: failed for entry ${entry.id}`, err);
  }
}
