"use client";

import { useEffect, useState } from "react";
import { Alert, Link } from "@cofob2/design-system-react";
import { withoutOldDomainMarker } from "../lib/old-domain";

export function OldDomainNotice() {
  const [visible, setVisible] = useState(false);

  // This component is before the page, so this effect reads the URL before a page can replace it.
  useEffect(() => {
    const cleanUrl = withoutOldDomainMarker(location.href);
    if (cleanUrl === null) return;
    window.history.replaceState(window.history.state, "", cleanUrl);
    Promise.resolve().then(() => setVisible(true));
  }, []);

  if (!visible) return null;
  return (
    <Alert
      variant="banner"
      tone="warning"
      title="This site has moved"
      dismissLabel="Dismiss"
      onDismiss={() => setVisible(false)}
    >
      The new address is <Link href="/">flash.rskey.dev</Link>. Update your bookmarks.
    </Alert>
  );
}
