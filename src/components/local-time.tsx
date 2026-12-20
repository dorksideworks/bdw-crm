"use client";

import { useSyncExternalStore } from "react";

const format = (iso: string, timeZone?: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone,
  }).format(new Date(iso));

const subscribe = () => () => {};

/** Renders UTC on the server, then switches to the viewer's own time zone. */
export function LocalTime({ iso }: { iso: string }) {
  const text = useSyncExternalStore(subscribe, () => format(iso), () => format(iso, "UTC"));
  return <time dateTime={iso}>{text}</time>;
}
