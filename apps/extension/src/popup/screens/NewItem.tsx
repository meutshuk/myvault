import { Button, Icon, PopupShell, ScreenHeader, ListRow } from "../../ui";
import { hostOf } from "../activeTab";

export type Kind = "login" | "card" | "note";

type Props = {
  /** The page the popup was opened on, if it is a web page. */
  tabUrl: string | null;
  onBack: () => void;
  onPick: (kind: Kind, url?: string) => void;
};

/** "Choose what to create". */
export function NewItem({ tabUrl, onBack, onPick }: Props) {
  return (
    <PopupShell header={<ScreenHeader title="New Item" onBack={onBack} action={<span className="mv-tag">3 types</span>} />}>
      {tabUrl ? (
        <div className="mv-card mv-stack">
          <div className="mv-section-head">
            <span>Active tab detected</span>
            <span className="mono">{hostOf(tabUrl)}</span>
          </div>
          <Button icon="plus" onClick={() => onPick("login", tabUrl)}>
            Add Login
          </Button>
        </div>
      ) : null}
      <section className="mv-stack" aria-label="Choose item type">
        <div className="mv-section-head">
          <span>Choose what to create</span>
        </div>
        <ListRow icon="login" title="Login" subtitle="Username, password, 2FA, and site URL" onClick={() => onPick("login")} />
        <ListRow icon="card" title="Credit Card" subtitle="Card number, expiry, security code" onClick={() => onPick("card")} />
        <ListRow icon="note" title="Secure Note" subtitle="Encrypted recovery codes or private text" onClick={() => onPick("note")} />
      </section>
      <p className="mv-note">
        <Icon name="info" size={13} /> SSH keys and hosts are created in the MyVault desktop app.
      </p>
    </PopupShell>
  );
}
