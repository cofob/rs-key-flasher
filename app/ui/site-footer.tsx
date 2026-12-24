// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import type { ReactNode } from "react";
import { RS_KEY_REPOSITORY_URL } from "../../lib/release-attestation";
import { Wordmark } from "./site-header";

const SOURCE = "https://github.com/cofob/rs-key-flasher";

export function SiteFooter({ children }: { children?: ReactNode }) {
  return (
    <footer className="site-footer">
      <div className="wrap bar">
        <Wordmark />
        {children}
        <div className="links">
          <a href={RS_KEY_REPOSITORY_URL}>Firmware</a>
          <a href="https://docs.rskey.dev/">Documentation</a>
          <a href={SOURCE}>Source code</a>
          <a href={`${SOURCE}/blob/main/LICENSE`}>AGPL-3.0</a>
          <a href="https://cofob.dev/">Site by cofob</a>
        </div>
      </div>
    </footer>
  );
}
