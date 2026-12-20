"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { deleteEntries, updateEntry } from "@/app/actions";
import type { Entry } from "@/lib/entry";
import { ConfirmButton } from "./confirm-button";
import { LocalTime } from "./local-time";

const FIELDS = [
  { name: "fullName", label: "Full name", type: "text" },
  { name: "emailAddress", label: "Email address", type: "email" },
  { name: "contactNumber", label: "Contact number", type: "tel" },
  { name: "personalID", label: "Personal ID", type: "text" },
] as const;

export function EntryDrawer({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const attempt = (action: () => Promise<void>) =>
    startTransition(async () => {
      try {
        await action();
      } catch {
        setErrors({ body: "That didn’t go through. Check your connection and try again." });
      }
    });

  // Field names in messages are API names; show the form's own labels instead.
  const errorFor = (name: string, label: string) => errors[name]?.replace(name, label);

  return (
    <dialog
      ref={dialog}
      className="drawer"
      aria-labelledby="drawer-title"
      onClose={onClose}
      onMouseDown={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const input = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
          attempt(async () => {
            const result = await updateEntry(entry.id, input);
            setErrors(result);
            if (Object.keys(result).length === 0) dialog.current?.close();
          });
        }}
      >
        <header>
          <div>
            <h2 id="drawer-title">{entry.fullName}</h2>
            <p className="muted">Entry {entry.id}, received <LocalTime iso={entry.createdAt} /></p>
          </div>
          <button type="button" className="btn quiet" onClick={() => dialog.current?.close()}>Close</button>
        </header>

        <div className="drawer-body">
          <p className="links">
            <a className="btn" href={`mailto:${encodeURIComponent(entry.emailAddress)}`}>Send email</a>
            <a className="btn" href={`tel:${entry.contactNumber.replace(/[^\d+]/g, "")}`}>Call</a>
          </p>
          {FIELDS.map((f) => (
            <label className="field" key={f.name}>
              {f.label}
              <input name={f.name} type={f.type} defaultValue={entry[f.name]} aria-invalid={Boolean(errors[f.name])} />
              {errors[f.name] && <span className="error">{errorFor(f.name, f.label)}</span>}
            </label>
          ))}
          <label className="field">
            Message (optional)
            <textarea name="message" rows={7} defaultValue={entry.message ?? ""} aria-invalid={Boolean(errors.message)} />
            {errors.message && <span className="error">{errorFor("message", "Message")}</span>}
          </label>
          {errors.body && <p className="error" role="alert">{errors.body}</p>}
        </div>

        <footer>
          <ConfirmButton
            label="Delete"
            confirmLabel="Delete permanently"
            disabled={pending}
            onConfirm={() => attempt(async () => { await deleteEntries([entry.id]); dialog.current?.close(); })}
          />
          <button className="btn primary" disabled={pending}>{pending ? "Saving…" : "Save changes"}</button>
        </footer>
      </form>
    </dialog>
  );
}
