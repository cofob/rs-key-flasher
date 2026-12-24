"use client";

import { useEffect, useState } from "react";
import { Alert, Container, Link } from "@cofob2/design-system-react/static";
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
    <Container size="md" className="old-domain-notice">
      <Alert
        tone="warning"
        title="RS-Key Web Flasher has moved"
        dismissLabel="Dismiss"
        onDismiss={() => setVisible(false)}
      >
        The new address is <Link href="/">flash.rskey.dev</Link>. Update your bookmarks and links.
      </Alert>
    </Container>
  );
}
