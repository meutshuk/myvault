import { useEffect, useState } from "react";

import { api, type SshHostItem } from "../../lib/ipc";

/**
 * Loads the saved server behind a session, so the session screen can show its
 * address, sign-in key and trusted host key. Reloads when `refresh` changes,
 * for example once a newly trusted key has been saved.
 */
export function useHostSummary(hostId: string | null, refresh: unknown): SshHostItem | null {
  const [loaded, setLoaded] = useState<{ id: string; host: SshHostItem } | null>(null);
  useEffect(() => {
    if (!hostId) return;
    let active = true;
    api
      .itemGet(hostId)
      .then((payload) => {
        if (active && payload.type === "ssh_host") setLoaded({ id: hostId, host: payload });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [hostId, refresh]);
  return loaded && loaded.id === hostId ? loaded.host : null;
}
