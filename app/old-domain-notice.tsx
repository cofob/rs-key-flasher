"use client";

import { useEffect, useState } from "react";
import { withoutOldDomainMarker } from "../lib/old-domain";
import { Button } from "./ui/controls";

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
    <div className="notice warning banner" role="status">
      <div className="wrap">
        <p>
          <strong>This site has moved</strong>
          The new address is <a className="link" href={location.origin}>flash.rskey.dev</a>. Update your bookmarks.
        </p>
        <Button kind="minor" onClick={() => setVisible(false)}>Dismiss</Button>
      </div>
    </div>
  );
}
