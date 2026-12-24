"use client";

import { useEffect, useRef, useState } from "react";
import { createKonamiMatcher } from "../lib/konami";

/** Isaac dances on the full screen after the Konami code. A click, Enter, or Escape closes him. */
export function DancingIsaac() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const matches = createKonamiMatcher();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || (event.target instanceof Element && event.target.closest("input:not([type=radio], [type=checkbox]), textarea, select"))) return;
      // The code of a key is the same in each keyboard layout.
      if (matches(event.code)) setOpen(true);
    };
    // Some controls use the arrow keys, so the page reads the keys before them.
    document.addEventListener("keydown", onKeyDown, { capture: true });
    return () => document.removeEventListener("keydown", onKeyDown, { capture: true });
  }, []);

  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  if (!open) return null;
  return (
    <dialog ref={dialog} className="isaac" aria-label="Dancing Isaac" onClose={() => setOpen(false)}>
      <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>
        <video src="/isaac.webm" autoPlay loop muted playsInline />
      </button>
    </dialog>
  );
}
