import "server-only";
import { createHmac } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeEqual } from "./safe-equal";

const COOKIE = "crm_session";
const MAX_AGE = 60 * 60 * 24 * 7;

export const isConfigured = () =>
  Boolean(process.env.ADMIN_PASSWORD) && (process.env.SESSION_SECRET ?? "").length >= 32;

// Username and password are part of the key, so changing either signs everyone out.
const sign = (value: string) =>
  createHmac(
    "sha256",
    JSON.stringify([process.env.SESSION_SECRET, process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD]),
  )
    .update(value)
    .digest("hex");

export function checkCredentials(username: string, password: string) {
  const userOk = safeEqual(username, process.env.ADMIN_USERNAME || "admin");
  const passwordOk = safeEqual(password, process.env.ADMIN_PASSWORD ?? "");
  return isConfigured() && userOk && passwordOk;
}

export async function startSession() {
  const expires = String(Date.now() + MAX_AGE * 1000);
  (await cookies()).set(COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true,
    sameSite: "lax",
    // Plain HTTP stays usable when the server has no domain yet.
    secure: (await headers()).get("x-forwarded-proto") === "https",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}

export async function isSignedIn() {
  // Read the cookie before anything else: it is what makes Next.js render these pages
  // per request, instead of baking the signed-out result into the build.
  const [expires, signature] = ((await cookies()).get(COOKIE)?.value ?? "").split(".");
  if (!isConfigured()) return false;
  return Boolean(expires && signature) && safeEqual(signature, sign(expires)) && Number(expires) > Date.now();
}

export async function requireAdmin() {
  if (!(await isSignedIn())) redirect("/login");
}
