import { useEffect, useState } from "react";

import { Button, Icon } from "../ui";
import { hasHostAccess, requestHostAccess } from "./siteAccess";

/** On Firefox: asks once to let MyVault work on websites and reach the sync server. */
export function HostAccess() {
  const [granted, setGranted] = useState(true);

  useEffect(() => {
    let live = true;
    void hasHostAccess().then((ok) => live && setGranted(ok));
    return () => {
      live = false;
    };
  }, []);

  if (granted) return null;
  return (
    <div className="mv-card mv-stack" role="region" aria-label="Site access">
      <p className="mv-note">
        <Icon name="info" size={13} /> Firefox asks you to allow MyVault on websites. It is needed to reach your sync server and to fill logins on pages.
      </p>
      <Button
        icon="check"
        onClick={async () => {
          if (await requestHostAccess()) setGranted(true);
        }}
      >
        Allow on all sites
      </Button>
    </div>
  );
}
