import { useCallback, useEffect, useState } from "react";

import { api, type AutofillPending } from "../lib/ipc";

const NONE: AutofillPending = { kind: "none" };

/**
 * What autofill is waiting for, asked when the screen opens and whenever the app comes back
 * to the front (another app's fill request opens MyVault that way). `clear` hides it once
 * handled, until Android reports a new one.
 */
export function useAutofillPending(): [AutofillPending, () => void] {
  const [pending, setPending] = useState<AutofillPending>(NONE);

  const refresh = useCallback(() => {
    api
      .autofillPending()
      .then((next) => setPending((current) => (sameRequest(current, next) ? current : next)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  const clear = useCallback(() => setPending(NONE), []);
  return [pending, clear];
}

function sameRequest(a: AutofillPending, b: AutofillPending): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
