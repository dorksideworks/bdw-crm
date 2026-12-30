import "server-only";

/**
 * Posts an event to Klaviyo.
 *
 * Klaviyo has no "send this email now" endpoint. The supported route is to
 * record an event against a profile and let a Flow in Klaviyo, triggered by
 * that metric, send the message. So nothing here decides what the email says or
 * even whether one goes out: turning the flow on or off is done in Klaviyo,
 * which is where somebody who is not a programmer can change the wording.
 *
 * Two things worth knowing about the other end:
 *
 *   - A flow email obeys marketing consent unless the message is marked
 *     transactional in Klaviyo. An unsubscribed rep silently gets nothing.
 *   - Addresses at example.com and test.com are accepted with a 202 and then
 *     thrown away, so a test needs a real address.
 */

const API = "https://a.klaviyo.com/api/events";

/** Klaviyo pins its API by date; every request must say which one it speaks. */
const REVISION = "2026-10-15";

const env = (name: string) => (process.env[name] ?? "").trim();

export const isKlaviyoConfigured = () => env("KLAVIYO_PRIVATE_KEY").length > 0;

export type KlaviyoEvent = {
  /** Matched by name. Klaviyo creates the metric the first time it sees one. */
  metric: string;
  email: string;
  properties: Record<string, unknown>;
  /**
   * Makes a repeat of the same event harmless: Klaviyo discards a duplicate of
   * (profile, metric, uniqueID). Without it the key defaults to the timestamp
   * truncated to the second, so a retry a minute later would send twice.
   */
  uniqueID?: string;
};

/** Throws on anything but acceptance, so the caller can log what went wrong. */
export async function trackEvent(event: KlaviyoEvent): Promise<void> {
  const key = env("KLAVIYO_PRIVATE_KEY");
  if (!key) throw new Error("KLAVIYO_PRIVATE_KEY is not set");

  const res = await fetch(API, {
    method: "POST",
    cache: "no-store",
    headers: {
      Authorization: `Klaviyo-API-Key ${key}`,
      revision: env("KLAVIYO_REVISION") || REVISION,
      // Klaviyo is a JSON:API server and rejects plain application/json.
      "Content-Type": "application/vnd.api+json",
      accept: "application/vnd.api+json",
    },
    body: JSON.stringify({
      data: {
        type: "event",
        attributes: {
          properties: event.properties,
          ...(event.uniqueID ? { unique_id: event.uniqueID } : {}),
          metric: { data: { type: "metric", attributes: { name: event.metric } } },
          // The address alone. `external_id` is left out on purpose: Klaviyo's
          // Shopify integration already uses it for the Shopify customer id, and
          // writing a rep ID over that would fight the integration for the same
          // field on the same profile.
          profile: { data: { type: "profile", attributes: { email: event.email } } },
        },
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });

  // 202, not 200: Klaviyo has taken the event, not finished with it.
  if (res.status === 202) return;

  const detail = await res.text().catch(() => "");
  throw new Error(`Klaviyo answered ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`);
}
