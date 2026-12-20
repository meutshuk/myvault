import { useState } from "react";

import { IconButton } from "../../../components/Button";
import type { LoginItem } from "../../../lib/ipc";
import { FieldCard, ValueRow } from "../../../components/ItemParts";
import { OneTimeCode } from "../OneTimeCode";
import type { CopyControls } from "./copy";
import { ColouredSecret, NoteBlock } from "./parts";

type Props = { id: string; item: LoginItem; copy: CopyControls };

export function LoginDetail({ id, item, copy }: Props) {
  const [revealed, setRevealed] = useState(false);
  return (
    <>
      <FieldCard>
        <ValueRow
          label="Email or username"
          actions={item.username ? copy.button("username", "username") : undefined}
        >
          {item.username || <span className="muted">Not set</span>}
        </ValueRow>
        <ValueRow
          label="Password"
          mono
          actions={
            item.password ? (
              <>
                <IconButton
                  icon={revealed ? "eyeOff" : "eye"}
                  label={revealed ? "Hide password" : "Show password"}
                  onClick={() => setRevealed((value) => !value)}
                />
                {copy.button("password", "password")}
              </>
            ) : undefined
          }
        >
          {!item.password ? (
            <span className="muted">Not set</span>
          ) : revealed ? (
            <span className="secret">
              <ColouredSecret value={item.password} />
            </span>
          ) : (
            <span className="secret-mask" aria-label="Password hidden">
              {"•".repeat(Math.min(item.password.length, 16))}
            </span>
          )}
        </ValueRow>
        {item.totp?.trim() && <OneTimeCode id={id} actions={copy.button("totp", "one-time code")} />}
      </FieldCard>

      <FieldCard>
        <div className="cell-stack">
          <span className="cell-label">Websites ({item.urls.length})</span>
          {item.urls.length === 0 ? (
            <span className="hint">No websites added</span>
          ) : (
            item.urls.map((url) => (
              <span key={url} className="website mono">
                {url}
              </span>
            ))
          )}
        </div>
      </FieldCard>

      {item.notes && <NoteBlock text={item.notes} />}
    </>
  );
}
