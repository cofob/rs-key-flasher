// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

"use client";

// The landing page and the WebAuthn playground use the same key.
const THEME_KEY = "rskey-landing.theme";

/** Runs before the first paint, so the page does not flash in the wrong theme. */
const SCRIPT = `(() => {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    let saved;
    try { saved = localStorage.getItem("${THEME_KEY}"); } catch {}
    document.documentElement.dataset.theme = (saved ? saved === "dark" : system.matches) ? "dark" : "light";
  };
  apply();
  system.addEventListener("change", apply);
})()`;

export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />;
}

function toggleTheme(): void {
  const { dataset } = document.documentElement;
  dataset.theme = dataset.theme === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(THEME_KEY, dataset.theme);
  } catch {
    // Storage can be disabled. The choice then lasts until the page closes.
  }
}

export function ThemeToggle() {
  return (
    <button className="theme-toggle" type="button" aria-label="Change theme" title="Change theme" onClick={toggleTheme}>
      <svg className="icon moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 14a9 9 0 0 1-10.8-11 9.2 9.2 0 1 0 10.8 11Z" /></svg>
      <svg className="icon sun" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41m0-14.14-1.41 1.41M6.34 17.66l-1.41 1.41" />
      </svg>
    </button>
  );
}
