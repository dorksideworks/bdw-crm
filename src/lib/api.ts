import "server-only";
import type { ZodError } from "zod";
import { corsFor, hasApiKey, isApiKeyConfigured, isForeignPage } from "./api-access";
import { fieldErrors } from "./entry";
import { allow, clientIp } from "./rate-limit";

const MAX_BODY_BYTES = 64 * 1024;
const REQUESTS_PER_MINUTE = 60;

export type Reply = { status: number; body: unknown };

type Handler = () => Reply | Promise<Reply>;

const reply = ({ status, body }: Reply, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...headers, "Cache-Control": "no-store" } });

async function run(handler: Handler): Promise<Reply> {
  try {
    return await handler();
  } catch (err) {
    console.error("API error", err);
    return { status: 500, body: { error: "Something went wrong" } };
  }
}

const withinLimit = (req: Request) => allow(`api:${clientIp(req.headers)}`, REQUESTS_PER_MINUTE, 60_000);
const ORIGIN_NOT_ALLOWED: Reply = { status: 403, body: { error: "Origin not allowed" } };
const TOO_MANY: Reply = { status: 429, body: { error: "Too many requests, try again in a minute" } };

/** For form submissions from a browser: checks the origin and the rate limit. */
export async function fromWebsite(req: Request, handler: Handler) {
  const cors = corsFor(req);
  if (!cors) return reply(ORIGIN_NOT_ALLOWED);
  if (!withinLimit(req)) return reply(TOO_MANY, cors);
  return reply(await run(handler), cors);
}

/** For server-to-server calls: requires the secret key. */
export async function withApiKey(req: Request, handler: Handler) {
  if (isForeignPage(req)) return reply(ORIGIN_NOT_ALLOWED);
  if (!isApiKeyConfigured())
    return reply({ status: 503, body: { error: "API_KEY is not set up on the server (32+ characters)" } });
  if (!hasApiKey(req)) {
    // Only failures are limited, so a busy website server is never locked out.
    if (!withinLimit(req)) return reply(TOO_MANY);
    return reply({ status: 401, body: { error: "Missing or incorrect X-API-Key header" } });
  }
  return reply(await run(handler));
}

async function parseBody(req: Request): Promise<unknown> {
  try {
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("multipart/form-data")) return Object.fromEntries(await req.formData());
    const text = await req.text();
    if (type.includes("application/x-www-form-urlencoded"))
      return Object.fromEntries(new URLSearchParams(text));
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Reads a JSON object or a regular HTML form, or returns the error reply to send. */
export async function readFields(
  req: Request,
): Promise<{ fields: Record<string, unknown>; error?: never } | { fields?: never; error: Reply }> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES)
    return { error: { status: 413, body: { error: "Request body is too large" } } };
  const body = await parseBody(req);
  if (!body || typeof body !== "object" || Array.isArray(body))
    return { error: { status: 400, body: { error: "Send the fields as a JSON object or form data" } } };
  return { fields: body as Record<string, unknown> };
}

export const invalid = (error: ZodError): Reply => ({
  status: 422,
  body: { error: "Validation failed", fields: fieldErrors(error) },
});

export function preflight(req: Request) {
  const cors = corsFor(req);
  return new Response(null, { status: cors ? 204 : 403, headers: cors ?? {} });
}
