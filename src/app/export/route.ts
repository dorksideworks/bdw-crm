import { isSignedIn } from "@/lib/auth";
import { listEntries, parseFilters } from "@/lib/db";
import { STATUS_LABEL } from "@/lib/entry";

const PHONE = /^\+?[\d\s().-]+$/;

function cell(value: string | number | null) {
  let text = String(value ?? "");
  // Submissions are untrusted: stop spreadsheets from running them as formulas.
  if (/^[=+\-@\t\r]/.test(text) && !PHONE.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function GET(req: Request) {
  if (!(await isSignedIn())) return new Response("Sign in first", { status: 401 });
  const params = new URL(req.url).searchParams;
  const rows = listEntries(parseFilters((k) => params.get(k))).map((e) => [
    e.id, e.fullName, e.emailAddress, e.contactNumber, e.personalID, e.message, STATUS_LABEL[e.status], e.createdAt,
  ]);
  const header = ["ID", "Full name", "Email address", "Contact number", "Personal ID", "Message", "Status", "Received (UTC)"];
  const csv = [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  return new Response("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="bodywise-entries-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
