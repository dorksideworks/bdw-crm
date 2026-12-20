"use client";

import { useState } from "react";

/** A button that asks once more before doing something permanent. */
export function ConfirmButton({ label, confirmLabel, disabled, onConfirm }: {
  label: string;
  confirmLabel: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return <button type="button" className="btn danger" disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="confirm">
      <button type="button" className="btn danger solid" disabled={disabled} onClick={() => { setAsking(false); onConfirm(); }}>
        {confirmLabel}
      </button>
      <button type="button" className="btn" autoFocus onClick={() => setAsking(false)}>Cancel</button>
    </span>
  );
}
