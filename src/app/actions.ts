"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { checkCredentials, endSession, isConfigured, requireAdmin, startSession } from "@/lib/auth";
import * as db from "@/lib/db";
import { entrySchema, fieldErrors, isStatus, type Status } from "@/lib/entry";
import { allow, clientIp, reset } from "@/lib/rate-limit";

export type LoginState = { error?: string; username?: string };

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const username = String(form.get("username") ?? "");
  if (!isConfigured())
    return { username, error: "Login isn't set up. Set ADMIN_PASSWORD and SESSION_SECRET (32+ characters) in .env, then restart." };

  const key = `login:${clientIp(await headers())}`;
  if (!allow(key, 10, 15 * 60_000))
    return { username, error: "Too many attempts. Try again in 15 minutes." };
  if (!checkCredentials(username, String(form.get("password") ?? "")))
    return { username, error: "That username and password don't match." };

  reset(key);
  await startSession();
  redirect("/");
}

export async function logout() {
  await endSession();
  redirect("/login");
}

// Server action arguments arrive over the network, so they are checked like any other input.
const validIds = (ids: unknown): number[] =>
  Array.isArray(ids) ? ids.filter((id) => Number.isSafeInteger(id)).slice(0, 500) : [];

export async function setStatus(ids: number[], status: Status) {
  await requireAdmin();
  if (isStatus(status)) db.setStatus(validIds(ids), status);
  revalidatePath("/");
}

export async function deleteEntries(ids: number[]) {
  await requireAdmin();
  db.deleteEntries(validIds(ids));
  revalidatePath("/");
}

/** Returns error messages per field; an empty object means it was saved. */
export async function updateEntry(id: number, input: Record<string, string>): Promise<Record<string, string>> {
  await requireAdmin();
  const parsed = entrySchema.safeParse(input);
  if (!parsed.success) return fieldErrors(parsed.error);
  const [validId] = validIds([id]);
  if (validId) db.updateEntry(validId, parsed.data);
  revalidatePath("/");
  return {};
}
