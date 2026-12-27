import { useState } from "react";

import { Button, ConfirmDialog, IconButton, Secret, useSay } from "../../ui";
import { send } from "../ipc";
import { formatDate } from "../items";
import { useCopyValue } from "../useCopy";

type Props = {
  id: string;
  /** When each password was replaced, in Unix seconds. */
  dates: number[];
  onChanged: () => void;
};

/**
 * The passwords a login had before. This holds only when each was replaced; a password is
 * fetched when it is asked for, and at most one is here at a time.
 */
export function PasswordHistory({ id, dates, onChanged }: Props) {
  const say = useSay();
  const copy = useCopyValue();
  const [shown, setShown] = useState<{ date: number; password: string } | null>(null);
  const [clearing, setClearing] = useState(false);

  if (dates.length === 0) return null;

  async function fetchOne(date: number): Promise<string | null> {
    return send<{ password: string }>({ type: "old_password", id, changedAt: date })
      .then((old) => old.password)
      .catch(() => null);
  }

  async function toggle(date: number) {
    if (shown?.date === date) return setShown(null);
    const password = await fetchOne(date);
    if (password === null) say("Couldn’t show that password.");
    else setShown({ date, password });
  }

  async function copyOne(date: number) {
    const password = await fetchOne(date);
    if (password === null) say("Couldn’t copy that password.");
    else await copy("Old password", password);
  }

  return (
    <>
      <section className="mv-card mv-fields" aria-label="Password history">
        <div className="mv-card-head">
          <h2>Password history</h2>
          <Button variant="ghost" compact onClick={() => setClearing(true)}>
            Clear
          </Button>
        </div>
        {dates.map((date) => {
          const when = formatDate(new Date(date * 1000));
          const visible = shown?.date === date;
          return (
            <div key={date} className="mv-fieldrow">
              <div className="mv-fieldrow-text">
                <span className="mv-fieldrow-label">Used until {when}</span>
                <span className="mv-fieldrow-value mono">{visible ? <Secret value={shown.password} /> : "••••••••••••"}</span>
              </div>
              <div className="mv-fieldrow-actions">
                <IconButton
                  icon={visible ? "eyeOff" : "eye"}
                  label={`${visible ? "Hide" : "Show"} the password used until ${when}`}
                  aria-pressed={visible}
                  onClick={() => void toggle(date)}
                />
                <IconButton icon="copy" label={`Copy the password used until ${when}`} onClick={() => void copyOne(date)} />
              </div>
            </div>
          );
        })}
      </section>
      {clearing ? (
        <ConfirmDialog
          title="Clear the password history?"
          text="The old passwords are removed from all your devices. This can’t be undone."
          action="Clear history"
          onClose={() => setClearing(false)}
          run={async () => {
            await send({ type: "old_passwords_clear", id }).catch(() => {
              throw new Error("Couldn’t clear the history. Try again.");
            });
            say("Password history cleared.");
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}
