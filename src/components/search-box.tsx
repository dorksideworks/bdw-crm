"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export function SearchBox({ initial }: { initial: string }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastSent = useRef(initial);

  // Follow changes made elsewhere, such as "Clear filters" or the back button.
  useEffect(() => {
    if (initial !== lastSent.current) {
      lastSent.current = initial;
      setValue(initial);
    }
  }, [initial]);
  useEffect(() => () => clearTimeout(timer.current), []);

  function search(text: string) {
    clearTimeout(timer.current);
    const q = text.trim();
    if (q === lastSent.current) return;
    lastSent.current = q;
    const params = new URLSearchParams(window.location.search);
    params.delete("page");
    if (q) params.set("q", q);
    else params.delete("q");
    router.replace(`/?${params}`);
  }

  return (
    <form role="search" onSubmit={(e) => { e.preventDefault(); search(value); }}>
      <input
        className="search"
        type="search"
        aria-label="Search entries"
        placeholder="Search name, email, phone or ID"
        value={value}
        maxLength={200}
        onChange={(e) => {
          const text = e.target.value;
          setValue(text);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => search(text), 250);
        }}
      />
    </form>
  );
}
