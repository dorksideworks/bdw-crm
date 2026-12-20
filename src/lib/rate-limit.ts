import "server-only";

// In-memory is enough here: the app runs as a single process.
const hits = new Map<string, { count: number; resetAt: number }>();

/** Records a hit and returns false once `limit` is exceeded within the window. */
export function allow(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
  const hit = hits.get(key);
  if (!hit || hit.resetAt < now) {
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  return ++hit.count <= limit;
}

export const reset = (key: string) => hits.delete(key);

/** The bundled Caddy proxy overwrites X-Forwarded-For with the real client address. */
export const clientIp = (headers: Headers) =>
  headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "direct";
