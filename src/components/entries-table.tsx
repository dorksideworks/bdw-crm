"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { deleteEntries, setStatus } from "@/app/actions";
import { STATUSES, STATUS_LABEL, type Entry, type Status } from "@/lib/entry";
import { ConfirmButton } from "./confirm-button";
import { EntryDrawer } from "./entry-drawer";
import { LocalTime } from "./local-time";

type SortKey = "fullName" | "personalID" | "status" | "createdAt";
type Props = {
  entries: Entry[];
  sort: SortKey;
  dir: "asc" | "desc";
  sortLinks: Record<SortKey, string>;
};

export function EntriesTable({ entries, sort, dir, sortLinks }: Props) {
  const router = useRouter();
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const [openId, setOpenId] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  // Pick up new submissions when the admin comes back to this tab.
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [router]);

  // Only rows on screen count as selected, so bulk actions never touch hidden rows.
  const selected = entries.filter((e) => checked.has(e.id)).map((e) => e.id);
  const open = entries.find((e) => e.id === openId);

  const run = (action: () => Promise<void>) =>
    startTransition(async () => {
      setFailed(false);
      try {
        await action();
      } catch {
        setFailed(true);
      }
    });

  const toggle = (id: number) => {
    const next = new Set(checked);
    if (!next.delete(id)) next.add(id);
    setChecked(next);
  };

  const sortable = (key: SortKey, label: string) => (
    <th aria-sort={sort === key ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <Link href={sortLinks[key]} scroll={false}>{label}<i aria-hidden>{sort !== key ? "" : dir === "asc" ? "↑" : "↓"}</i></Link>
    </th>
  );

  return (
    <>
      {failed && <p className="error" role="alert">That change wasn’t saved. Check your connection and try again.</p>}

      {selected.length > 0 && (
        <div className="bulk" role="region" aria-label="Actions for selected entries">
          <strong>{selected.length} selected</strong>
          {STATUSES.map((s) => (
            <button key={s} className="btn" disabled={pending}
              onClick={() => run(async () => { await setStatus(selected, s); setChecked(new Set()); })}>
              Mark {STATUS_LABEL[s].toLowerCase()}
            </button>
          ))}
          <ConfirmButton
            label="Delete"
            confirmLabel={`Delete ${selected.length} permanently`}
            disabled={pending}
            onConfirm={() => run(() => deleteEntries(selected))}
          />
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="check">
                <input
                  type="checkbox"
                  aria-label="Select all entries on this page"
                  checked={selected.length === entries.length}
                  ref={(el) => { if (el) el.indeterminate = selected.length > 0 && selected.length < entries.length; }}
                  onChange={() => setChecked(selected.length === entries.length ? new Set() : new Set(entries.map((e) => e.id)))}
                />
              </th>
              {sortable("fullName", "Name")}
              <th>Contact number</th>
              {sortable("personalID", "Personal ID")}
              <th>Message</th>
              {sortable("status", "Status")}
              {sortable("createdAt", "Received")}
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} className={checked.has(e.id) ? "checked" : undefined} onClick={() => setOpenId(e.id)}>
                <td className="check" onClick={(ev) => ev.stopPropagation()}>
                  <input type="checkbox" aria-label={`Select ${e.fullName}`} checked={checked.has(e.id)} onChange={() => toggle(e.id)} />
                </td>
                <td className="person">
                  <button type="button" className="name">{e.fullName}</button>
                  <span>{e.emailAddress}</span>
                </td>
                <td className="nowrap">{e.contactNumber}</td>
                <td className="nowrap">{e.personalID}</td>
                <td className="message">{e.message ?? <span className="muted">No message</span>}</td>
                <td onClick={(ev) => ev.stopPropagation()}>
                  <select
                    className={`status ${e.status}`}
                    aria-label={`Status of ${e.fullName}`}
                    value={e.status}
                    disabled={pending}
                    onChange={(ev) => { const s = ev.target.value as Status; run(() => setStatus([e.id], s)); }}
                  >
                    {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                  </select>
                </td>
                <td className="nowrap"><LocalTime iso={e.createdAt} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {open && <EntryDrawer key={open.id} entry={open} onClose={() => setOpenId(null)} />}
    </>
  );
}
