import { useCallback, useEffect, useState } from "react";

import { Home } from "../../popup/Home";
import { IpcError, send, type Status } from "../../popup/ipc";
import { Unlock } from "../../popup/screens/Unlock";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  const [round, setRound] = useState(0);
  const refresh = useCallback(() => setRound((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    send<Status>({ type: "status" })
      .then((next) => {
        if (!live) return;
        setStatus(next);
        setUnavailable(false);
      })
      .catch((error) => {
        if (live && error instanceof IpcError) setUnavailable(true);
      });
    return () => {
      live = false;
    };
  }, [round]);

  if (unavailable) {
    return (
      <div className="mv-popup">
        <main className="mv-body">
          <p className="mv-sub">MyVault is starting. <button className="mv-link" onClick={refresh}>Try again</button></p>
        </main>
      </div>
    );
  }
  if (!status) return <div className="mv-popup" aria-busy="true" />;
  if (status.state === "unlocked") return <Home status={status} onChange={refresh} />;
  return <Unlock status={status} onChange={refresh} />;
}
