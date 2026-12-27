import { useEffect, useState } from "react";

import { Button, IconButton } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FieldCard, ValueRow } from "../../components/ItemParts";
import { formatDate } from "../../lib/format";
import { api } from "../../lib/ipc";
import { couldNot, useSay } from "../../lib/toast";
import { ColouredSecret } from "./detail/parts";
import { copiedText } from "./useCopyField";

type Props = {
  id: string;
  copyClearSecs: number;
  /** Changes when a sync finishes. */
  refreshKey: number;
  onChanged?: () => void;
};

/**
 * The passwords a login had before. This holds only when each was replaced; a password is
 * fetched when it is asked for, and at most one is here at a time.
 */
export function PasswordHistoryCard({ id, copyClearSecs, refreshKey, onChanged }: Props) {
  const say = useSay();
  const [dates, setDates] = useState<number[]>([]);
  const [shown, setShown] = useState<{ date: number; password: string } | null>(null);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .oldPasswordDates(id)
      .then((loaded) => {
        if (active) setDates(loaded);
      })
      .catch((err) => {
        if (active) say(couldNot("load the password history", err));
      });
    return () => {
      active = false;
    };
  }, [id, refreshKey, say]);

  if (dates.length === 0) return null;

  async function toggle(date: number) {
    if (shown?.date === date) return setShown(null);
    try {
      setShown({ date, password: await api.oldPasswordReveal(id, date) });
    } catch (err) {
      say(couldNot("show that password", err));
    }
  }

  function copy(date: number) {
    api
      .oldPasswordCopy(id, date)
      .then(() => say(copiedText("Old password", copyClearSecs)))
      .catch((err) => say(couldNot("copy that password", err)));
  }

  return (
    <section aria-label="Password history">
      <FieldCard>
        <div className="card-head">
          <h2 className="card-title">Password history</h2>
          <Button variant="quiet" size="small" onClick={() => setClearing(true)}>
            Clear
          </Button>
        </div>
        {dates.map((date) => {
          const when = formatDate(new Date(date * 1000));
          const visible = shown?.date === date;
          return (
            <ValueRow
              key={date}
              label={`Used until ${when}`}
              mono
              actions={
                <>
                  <IconButton
                    icon={visible ? "eyeOff" : "eye"}
                    label={`${visible ? "Hide" : "Show"} the password used until ${when}`}
                    onClick={() => void toggle(date)}
                  />
                  <IconButton icon="copy" label={`Copy the password used until ${when}`} onClick={() => copy(date)} />
                </>
              }
            >
              {visible ? (
                <span className="secret">
                  <ColouredSecret value={shown.password} />
                </span>
              ) : (
                <span className="secret-mask" aria-label="Old password hidden">
                  {"•".repeat(12)}
                </span>
              )}
            </ValueRow>
          );
        })}
      </FieldCard>
      {clearing && (
        <ConfirmDialog
          title="Clear the password history?"
          text="The old passwords are removed from all your devices. This can’t be undone."
          action="Clear history"
          onClose={() => setClearing(false)}
          run={async () => {
            await api.oldPasswordsClear(id);
            setDates([]);
            say("Password history cleared.");
            onChanged?.();
          }}
        />
      )}
    </section>
  );
}
