import { useEffect, useState, type ReactNode } from "react";

import { hostOf } from "../activeTab";
import { AutofillNotice } from "../autofill";
import { Button, FieldRow, Glyph, PopupShell, ScreenHeader, TotpBadge } from "../../ui";
import { copyText } from "../clipboard";
import { useAutofill, useTotp } from "../hooks";
import { send, type IndexEntry } from "../ipc";
import { TYPE_ICON, TYPE_LABEL } from "../items";

type Item = Record<string, unknown> & { type: string; name: string };

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function expiry(item: Item): string {
  const month = text(item.exp_month);
  const year = text(item.exp_year);
  return month && year ? `${month.padStart(2, "0")}/${year.slice(-2)}` : "";
}

type Props = {
  entry: IndexEntry;
  folderName: string | null;
  /** The page the popup was opened on, if it is a web page. */
  tabUrl?: string | null;
  onBack: () => void;
  onEdit: () => void;
  /** After the item was deleted. */
  onDeleted: () => void;
};

export function Detail({ entry, folderName, tabUrl = null, onBack, onEdit, onDeleted }: Props) {
  const [item, setItem] = useState<Item | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const totp = useTotp(entry.id, entry.has_totp);
  const [fitsTab, setFitsTab] = useState(false);
  const autofill = useAutofill();

  useEffect(() => {
    let live = true;
    send<Item>({ type: "view", id: entry.id })
      .then((next) => live && setItem(next))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [entry.id]);

  useEffect(() => {
    if (!tabUrl || entry.item_type !== "login") return;
    let live = true;
    send<IndexEntry[]>({ type: "matches", url: tabUrl })
      .then((found) => live && setFitsTab(found.some((candidate) => candidate.id === entry.id)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [tabUrl, entry.id, entry.item_type]);

  async function remove() {
    await send({ type: "remove", id: entry.id }).catch(() => {});
    onDeleted();
  }

  const copy = (value: string) => copyText(value);
  const editable = entry.item_type !== "ssh_key" && entry.item_type !== "ssh_host";

  return (
    <PopupShell
      header={
        <ScreenHeader
          title="Vault"
          onBack={onBack}
          action={
            editable ? (
              <Button variant="secondary" compact icon="edit" onClick={onEdit}>
                Edit
              </Button>
            ) : null
          }
        />
      }
    >
      <div className="mv-itemhead">
        <span className="mv-row-glyph mv-row-glyph-lg">
          <Glyph icon={TYPE_ICON[entry.item_type] ?? "note"} image={entry.icon} size={32} />
        </span>
        <div>
          <h1 className="mv-title mv-title-sm">{entry.name}</h1>
          <div className="mv-tags">
            <span className="mv-tag-pill">{TYPE_LABEL[entry.item_type] ?? "Item"}</span>
            {folderName ? <span className="mv-tag-pill">{folderName}</span> : null}
          </div>
        </div>
      </div>

      {fitsTab && tabUrl ? (
        <Button icon="autofill" onClick={() => void autofill.run(entry.id)}>
          Autofill on {hostOf(tabUrl)}
        </Button>
      ) : null}
      <AutofillNotice failure={autofill.failure} />

      {failed ? <p className="mv-note mv-note-error" role="alert">This item could not be opened.</p> : null}
      {!item && !failed ? <p className="mv-sub">Opening…</p> : null}

      {item ? (
        <div className="mv-card mv-fields">
          {fieldsFor(item, copy, totp, entry)}
        </div>
      ) : null}

      {item && text(item.notes) && item.type !== "note" ? (
        <div className="mv-card">
          <FieldRow label="Notes" value={text(item.notes)} onCopy={copy} />
        </div>
      ) : null}

      {item && Array.isArray(item.urls) && item.urls.length > 0 ? (
        <div className="mv-card">
          <span className="mv-fieldrow-label">Websites</span>
          {(item.urls as string[]).map((url) => (
            <span key={url} className="mv-fieldrow-value mono mv-url">
              {url}
            </span>
          ))}
        </div>
      ) : null}

      {item ? (
        confirming ? (
          <div className="mv-confirm" role="alertdialog" aria-label="Delete this item?">
            <p>Delete “{entry.name}”? It is removed on all your devices.</p>
            <div className="mv-chips">
              <Button variant="secondary" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button variant="danger" icon="trash" onClick={remove}>
                Delete
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" icon="trash" onClick={() => setConfirming(true)}>
            Delete item
          </Button>
        )
      ) : null}
    </PopupShell>
  );
}

function fieldsFor(
  item: Item,
  copy: (value: string) => Promise<boolean>,
  totp: ReturnType<typeof useTotp>,
  entry: IndexEntry,
): ReactNode {
  switch (item.type) {
    case "login":
      return (
        <>
          <FieldRow label="Username" value={text(item.username)} onCopy={copy} />
          <FieldRow label="Password" value={text(item.password)} secret onCopy={copy} />
          {entry.has_totp && totp ? (
            <FieldRow label="2FA code (TOTP)" value={totp.code} onCopy={copy}>
              <TotpBadge code={totp.code} remainingSecs={totp.remaining_secs} period={totp.period} />
            </FieldRow>
          ) : null}
        </>
      );
    case "card": {
      const number = text(item.number);
      return (
        <>
          <FieldRow label="Cardholder" value={text(item.cardholder_name)} onCopy={copy} />
          <FieldRow label="Card number" value={number} secret mask={number ? `•••• ${number.slice(-4)}` : ""} onCopy={copy} />
          <FieldRow label="Expires" value={expiry(item)} onCopy={copy} />
          {text(item.code) ? <FieldRow label="Security code" value={text(item.code)} secret onCopy={copy} /> : null}
          {text(item.pin) ? <FieldRow label="PIN" value={text(item.pin)} secret onCopy={copy} /> : null}
        </>
      );
    }
    case "note":
      return <FieldRow label="Note" value={text(item.content)} onCopy={copy} />;
    case "ssh_key":
      return (
        <>
          <FieldRow label="Key type" value={text(item.key_type)} />
          <FieldRow label="Public key" value={text(item.public_key)} mono onCopy={copy} />
          <p className="mv-note">The private key stays in the MyVault desktop app and is never shown in the browser.</p>
        </>
      );
    case "ssh_host":
      return (
        <>
          <FieldRow label="Host" value={`${text(item.hostname)}:${String(item.port ?? 22)}`} onCopy={copy} />
          <FieldRow label="Username" value={text(item.username)} onCopy={copy} />
          <p className="mv-note">Open the MyVault desktop app to connect.</p>
        </>
      );
    default:
      return <p className="mv-note">This kind of item can be opened in the MyVault desktop app.</p>;
  }
}
