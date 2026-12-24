"use client";

import { ToastProvider, ToastViewport } from "@cofob2/design-system-react/client";
import { OldDomainNotice } from "./old-domain-notice";

export function AppProviders({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <ToastProvider>
      <OldDomainNotice />
      {children}
      <ToastViewport position="bottom-right" />
    </ToastProvider>
  );
}
