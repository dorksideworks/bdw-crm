import { countByStatus } from "@/lib/db";

export const dynamic = "force-dynamic";

export function GET() {
  countByStatus(""); // throws if the database is unavailable
  return Response.json({ ok: true });
}
