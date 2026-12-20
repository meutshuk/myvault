import { useId } from "react";

import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { ItemGlyph } from "../../components/ItemGlyph";
import type { ItemType } from "../../lib/ipc";

/** The kinds of item the empty vault suggests first. */
export type StarterKind = "login" | "key" | "host" | "note";

const CARDS: { kind: StarterKind; type: ItemType; title: string; text: string; action: string }[] = [
  {
    kind: "login",
    type: "login",
    title: "Logins",
    text: "Store website credentials, API tokens and one-time code secrets.",
    action: "Add first login",
  },
  {
    kind: "key",
    type: "ssh_key",
    title: "SSH keys",
    text: "Generate an Ed25519 or ECDSA key, or import one you already have.",
    action: "Add SSH key",
  },
  {
    kind: "host",
    type: "ssh_host",
    title: "SSH hosts",
    text: "Save a server’s address, port and user, and link the key that signs you in.",
    action: "Add SSH host",
  },
  {
    kind: "note",
    type: "note",
    title: "Secure notes",
    text: "Encrypt env files, recovery codes and runbooks.",
    action: "Add note",
  },
];

type Props = {
  onChoose: (kind: StarterKind) => void;
  /** Opens the full list of item types, which also has credit cards. */
  onMore: () => void;
};

/** What a vault with nothing in it shows: where to start, one card for each common kind of item. */
export function StarterCards({ onChoose, onMore }: Props) {
  const prefix = useId();
  return (
    <div className="starter">
      <div className="starter-head">
        <h1 className="page-title">Your vault is ready</h1>
        <p className="muted">Start by adding a login, an SSH key, an SSH host or a secure note.</p>
      </div>
      <div className="starter-grid">
        {CARDS.map((card) => {
          const id = `${prefix}-${card.kind}`;
          return (
            // The button is named by its action, so it cannot be mistaken for the sidebar's
            // "SSH hosts" filter; the title and text describe it.
            <button
              key={card.kind}
              type="button"
              className="card starter-card"
              aria-labelledby={`${id}-action`}
              aria-describedby={`${id}-title ${id}-text`}
              onClick={() => onChoose(card.kind)}
            >
              <ItemGlyph type={card.type} size="large" />
              <span className="starter-card-title" id={`${id}-title`}>
                {card.title}
              </span>
              <span className="starter-card-text" id={`${id}-text`}>
                {card.text}
              </span>
              <span className="starter-cta" id={`${id}-action`}>
                {card.action}
                <Icon name="forward" size={16} />
              </span>
            </button>
          );
        })}
      </div>
      <p className="hint">
        Storing something else, such as a credit card?{" "}
        <Button variant="link" onClick={onMore}>
          See every kind of item
        </Button>
      </p>
    </div>
  );
}
