import { useState } from "react";

import { IconButton } from "../../../components/Button";
import { FieldCard, ValueRow } from "../../../components/ItemParts";
import type { HostRef, LoginItem } from "../../../lib/ipc";
import { OneTimeCodeHint } from "../../security/ItemAlert";
import { OneTimeCode } from "../OneTimeCode";
import type { CopyButtonFor } from "./copy";
import { ColouredSecret, LinkedHosts, NoteBlock } from "./parts";
import { WebsitesCard } from "./WebsitesCard";

type Props = {
  id: string;
  item: LoginItem;
  copy: CopyButtonFor;
  /** SSH hosts that sign in with this password. */
  usedBy: HostRef[] | null;
  onSelect?: (id: string) => void;
};

export function LoginDetail({ id, item, copy, usedBy, onSelect }: Props) {
  const [revealed, setRevealed] = useState(false);
  return (
    <>
      <FieldCard>
        <ValueRow label="Email or username" actions={item.username ? copy("username") : undefined}>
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
                {copy("password")}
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
              {"•".repeat(12)}
            </span>
          )}
        </ValueRow>
        {item.totp?.trim() && <OneTimeCode id={id} actions={copy("totp")} />}
        {usedBy !== null && usedBy.length > 0 && (
          <ValueRow label="Used by">
            <LinkedHosts hosts={usedBy} onSelect={onSelect} />
          </ValueRow>
        )}
      </FieldCard>
      <WebsitesCard id={id} urls={item.urls} />
      <OneTimeCodeHint id={id} />
      {item.notes && <NoteBlock text={item.notes} copy={copy("notes")} />}
    </>
  );
}
