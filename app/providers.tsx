"use client";

import { ThemeProvider } from "@cofob2/design-system-react";
import { OldDomainNotice } from "./old-domain-notice";

export function AppProviders({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <ThemeProvider>
      <OldDomainNotice />
      {children}
    </ThemeProvider>
  );
}
