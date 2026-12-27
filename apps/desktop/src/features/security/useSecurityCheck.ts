import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, toMessage, type ItemIndexEntry, type SecurityCheck } from "../../lib/ipc";
import type { ProblemKind, Security } from "../../lib/security";
import { couldNot, useSay } from "../../lib/toast";

/**
 * Keeps the password check up to date. `revision` changes whenever the vault was read again;
 * 0 means it has not been read yet. While the leak check is on, passwords the leak service
 * has not been asked about are asked about by themselves. After a failure that waits until
 * the person tries again or the vault is opened the next time.
 */
export function useSecurityCheck(
  items: ItemIndexEntry[],
  revision: number,
  onChanged: () => Promise<unknown>,
): Security {
  const say = useSay();
  const [check, setCheck] = useState<SecurityCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leaks, setLeaks] = useState<Security["leaks"]>("idle");
  const asking = useRef(false);
  const failed = useRef(false);
  const latest = useRef(0);

  /** Reads the result. An older answer that arrives late is dropped. */
  const read = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    const found = await api.securityCheck();
    if (mine === latest.current) {
      setCheck(found);
      setError(null);
    }
    return found;
  }, []);

  /** Asks the leak service, until nothing is due: a password may be saved meanwhile. */
  const ask = useCallback(
    async (everything: boolean) => {
      if (asking.current) return;
      asking.current = true;
      failed.current = false;
      setLeaks("checking");
      try {
        let found: SecurityCheck;
        do {
          await api.leakCheckRun(everything);
          everything = false;
          found = await read();
        } while (found.leak_check?.due);
      } catch {
        failed.current = true;
      }
      asking.current = false;
      setLeaks(failed.current ? "failed" : "idle");
    },
    [read],
  );

  useEffect(() => {
    if (revision === 0) return;
    read()
      .then((found) => {
        if (found.leak_check?.due && !failed.current) void ask(false);
      })
      .catch((err) => setError(toMessage(err)));
  }, [revision, read, ask]);

  return useMemo(() => {
    /** Runs a change, shows the new result, and says so when it did not work. */
    const run = (what: string, change: () => Promise<unknown>) => {
      change().catch((err) => say(couldNot(what, err)));
    };
    const setIgnored = async (id: string, kind: ProblemKind, ignored: boolean) => {
      await api.problemIgnore(id, kind, ignored);
      await onChanged();
    };
    return {
      check,
      error,
      leaks,
      nameOf: (id) => items.find((item) => item.id === id)?.name,
      turnOnLeaks: () =>
        run("turn on the leak check", async () => {
          await api.leakCheckSet(true);
          await read();
          await ask(false);
        }),
      turnOffLeaks: () =>
        run("turn off the leak check", async () => {
          await api.leakCheckSet(false);
          failed.current = false;
          setLeaks("idle");
          await read();
        }),
      checkLeaksAgain: () => void ask(true),
      ignore: (id, name, kind) =>
        run(`ignore the warning for ${name}`, async () => {
          await setIgnored(id, kind, true);
          say(`Ignored for ${name}.`, () =>
            run(`bring back the warning for ${name}`, () => setIgnored(id, kind, false)),
          );
        }),
      showIgnored: () =>
        run("bring back the ignored warnings", async () => {
          await api.problemsShowAgain();
          await onChanged();
        }),
    };
  }, [check, error, leaks, items, read, ask, onChanged, say]);
}
