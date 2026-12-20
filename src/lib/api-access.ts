import "server-only";
import { safeEqual } from "./safe-equal";

// Fails closed: only the exact value "public" accepts form submissions from anywhere.
export const isPublicApi = () => process.env.API_ACCESS?.trim() === "public";

const allowedOrigins = () =>
  (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, "").toLowerCase())
    .filter(Boolean);

const isAllowedOrigin = (origin: string) =>
  isPublicApi() || allowedOrigins().includes(origin.toLowerCase());

/**
 * CORS headers for a form submission, or null when the caller is not allowed.
 * Only POST is listed: the other methods need the secret key, which must never reach a browser.
 */
export function corsFor(req: Request): Record<string, string> | null {
  const shared = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
  };
  if (isPublicApi()) return { ...shared, "Access-Control-Allow-Origin": "*" };
  const origin = req.headers.get("origin");
  if (!origin || !isAllowedOrigin(origin)) return null;
  return { ...shared, "Access-Control-Allow-Origin": origin, Vary: "Origin" };
}

export const isApiKeyConfigured = () => (process.env.API_KEY ?? "").length >= 32;

export const hasApiKey = (req: Request) =>
  isApiKeyConfigured() && safeEqual(req.headers.get("x-api-key") ?? "", process.env.API_KEY!);

/** Servers send no Origin header, but a web page that does must be on an allowed site. */
export const isForeignPage = (req: Request) => {
  const origin = req.headers.get("origin");
  return origin !== null && !isAllowedOrigin(origin);
};
