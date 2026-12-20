import { useCallback, useEffect, useState } from "react";

import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { api, type AutofillStatus } from "../lib/ipc";

/**
 * Whether MyVault is the phone's autofill service, and a button to choose it. Android asks
 * the person to confirm on its own screen, so the status is read again when they return.
 */
export function AutofillCard() {
  const [status, setStatus] = useState<AutofillStatus | null>(null);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(() => {
    api
      .autofillStatus()
      .then((loaded) => {
        setStatus(loaded);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    // Android's chooser is another activity, and the webview does not always report a
    // change of visibility when it closes, so the window regaining focus counts too.
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  async function open() {
    try {
      await api.autofillOpenSettings();
    } catch {
      setFailed(true);
    }
  }

  if (status && !status.supported) return null;

  return (
    <section className="card m-autofill" aria-labelledby="autofill-title">
      <div className="m-autofill-head">
        <Icon name="shieldCheck" size={20} />
        <h2 id="autofill-title" className="m-card-title">
          Autofill
        </h2>
        {status?.enabled && <span className="tag m-autofill-on">On</span>}
      </div>
      <p className="settings-help">
        Fill logins in other apps and browsers. You unlock MyVault and pick the login each time.
        {status?.enabled
          ? " MyVault is your autofill service."
          : " Choose MyVault as your autofill service to turn it on."}{" "}
        Suggestions start with a later update of this build.
      </p>
      {failed && (
        <p className="m-note" role="alert">
          Couldn’t reach Android’s autofill settings.
        </p>
      )}
      {!status?.enabled && (
        <Button variant="primary" onClick={() => void open()} disabled={status === null}>
          Choose MyVault
        </Button>
      )}
      {status?.enabled && (
        <Button onClick={() => void open()}>Change autofill service</Button>
      )}
    </section>
  );
}
