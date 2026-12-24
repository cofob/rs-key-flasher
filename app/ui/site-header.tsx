// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

"use client";

import { useEffect, useRef, useState } from "react";
import { RS_KEY_REPOSITORY_URL } from "../../lib/release-attestation";
import { ThemeToggle } from "./theme";

export type Page = "releases" | "previews";

const LINKS: ReadonlyArray<{ label: string; href: string; page?: Page }> = [
  { label: "Releases", href: "/", page: "releases" },
  { label: "Previews", href: "/preview", page: "previews" },
  { label: "API", href: "/docs" },
];

export function Wordmark() {
  return (
    <a className="wordmark" href={LINKS[0].href} aria-label="RS-Key Web Flasher">
      {/* eslint-disable-next-line @next/next/no-img-element -- An SVG file does not need image optimization. */}
      <img src="/rs-key.svg" width="48" height="48" alt="" />RS-Key
    </a>
  );
}

export function SiteHeader({ page }: { page: Page }) {
  const [open, setOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const navigation = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    navigation.current?.querySelector("a")?.focus({ preventScroll: true });
    const events = new AbortController();
    const { signal } = events;
    const outside = (event: Event) => {
      if (!header.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, { signal });
    document.addEventListener("focusin", outside, { signal });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      menu.current?.focus();
    }, { signal });
    return () => events.abort();
  }, [open]);

  return (
    <>
      <a className="skip" href="#main-content">Skip to content</a>
      <header className="masthead" ref={header}>
        <div className="wrap bar">
          <Wordmark />
          <nav id="navigation" ref={navigation} className={open ? "navigation open" : "navigation"} aria-label="Main">
            {LINKS.map((link) => (
              <a key={link.href} href={link.href} aria-current={link.page === page ? "page" : undefined}>{link.label}</a>
            ))}
          </nav>
          <div className="utilities">
            <ThemeToggle />
            <a className="button github" aria-label="GitHub" href={RS_KEY_REPOSITORY_URL}>
              <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" stroke="none" d="M12 .7a11.6 11.6 0 0 0-3.67 22.6c.58.1.8-.25.8-.56v-2.16c-3.24.71-3.92-1.37-3.92-1.37-.52-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.71.08-.71 1.17.08 1.78 1.2 1.78 1.2 1.03 1.79 2.71 1.27 3.37.97.1-.76.4-1.27.74-1.56-2.58-.3-5.3-1.3-5.3-5.75 0-1.27.45-2.32 1.2-3.13-.12-.29-.52-1.47.11-3.08 0 0 .99-.31 3.2 1.19a11.2 11.2 0 0 1 5.82 0c2.22-1.5 3.19-1.19 3.19-1.19.64 1.61.24 2.79.12 3.08.75.81 1.2 1.86 1.2 3.13 0 4.46-2.72 5.45-5.31 5.74.42.36.79 1.07.79 2.16v3.18c0 .31.21.67.8.56A11.6 11.6 0 0 0 12 .7Z" />
              </svg>
              GitHub
            </a>
          </div>
          <button
            ref={menu}
            className="menu"
            type="button"
            aria-controls="navigation"
            aria-expanded={open}
            aria-label="Menu"
            onClick={() => setOpen(!open)}
          >
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={open ? "M5 5l14 14M5 19 19 5" : "M3 8h18M3 16h18"} /></svg>
          </button>
        </div>
      </header>
    </>
  );
}
