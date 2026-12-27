import { useEffect, useState, type ReactNode } from "react";

import { Button, FieldRow, Icon, ItemGlyph, Menu, PopupShell, ScreenHeader, TotpBadge, useSay } from "../../ui";
import { hostOf } from "../activeTab";
import { AutofillNotice } from "../autofill";
import { useAutofill, useTotp } from "../hooks";
import { send, type IndexEntry } from "../ipc";
import { TYPE_LABEL, formatDate, joinNames, typeIcon } from "../items";
import { useCopyValue } from "../useCopy";
import { describeWebsite, openWebsite } from "../website";
import { PasswordHistory } from "./PasswordHistory";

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
  /** The page the popup was opened on, when this login is for it. */
  fillsUrl?: string | null;
  footer?: ReactNode;
  onBack: () => void;
  onEdit: () => void;
  onTrash: () => void;
  /** The item changed here: load the list again. */
  onChanged: () => void;
};

export function Detail({ entry, folderName, fillsUrl = null, footer, onBack, onEdit, onTrash, onChanged }: Props) {
  const say = useSay();
  const [item, setItem] = useState<Item | null>(null);
  const [failed, setFailed] = useState(false);
  const [usedBy, setUsedBy] = useState<string[]>([]);
  const autofill = useAutofill();
  const { id, item_type: type, updated_at: updatedAt } = entry;

  // Again when it changes, here or in a sync.
  useEffect(() => {
    let live = true;
    send<Item>({ type: "view", id })
      .then((next) => {
        if (!live) return;
        setItem(next);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [id, updatedAt]);

  useEffect(() => {
    if (type !== "login" && type !== "ssh_key") return;
    let live = true;
    send<string[]>({ type: "used_by", id })
      .then((names) => live && setUsedBy(names))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, type]);

  async function toggleFavorite() {
    try {
      await send({ type: "update", id, edit: { favorite: !entry.favorite } });
      onChanged();
    } catch {
      say("Couldn’t change the favorite. Try again.");
    }
  }

  const editable = type !== "ssh_key" && type !== "ssh_host";
  const favoriteLabel = entry.favorite ? "Remove from favorites" : "Add to favorites";

  return (
    <PopupShell
      header={
        <ScreenHeader onBack={onBack}>
          <button
            type="button"
            className={`mv-icon-btn${entry.favorite ? " is-favorite" : ""}`}
            aria-label={favoriteLabel}
            title={favoriteLabel}
            onClick={() => void toggleFavorite()}
          >
            <Icon name={entry.favorite ? "starFill" : "star"} size={20} />
          </button>
          {editable ? (
            <Button variant="ghost" compact icon="edit" onClick={onEdit}>
              Edit
            </Button>
          ) : null}
          <Menu
            className="mv-icon-btn"
            label="More actions"
            options={[{ key: "trash", label: "Move to trash", icon: "trash", danger: true, onSelect: onTrash }]}
          >
            <Icon name="more" size={22} />
          </Menu>
        </ScreenHeader>
      }
      footer={footer}
    >
      <div className="mv-itemhead">
        <ItemGlyph type={type} icon={typeIcon(entry)} image={entry.icon} large />
        <div>
          <div className="mv-itemkind">
            <span>{TYPE_LABEL[type] ?? "Item"}</span>
            {folderName ? (
              <span className="mv-folder">
                <Icon name="folder" size={14} />
                {folderName}
              </span>
            ) : null}
          </div>
          <h1 className="mv-title">{entry.name}</h1>
        </div>
      </div>

      {fillsUrl ? (
        <Button icon="autofill" onClick={() => void autofill.run(id)}>
          Fill on {hostOf(fillsUrl)}
        </Button>
      ) : null}
      <AutofillNotice failure={autofill.failure} />

      {failed ? (
        <p className="mv-note mv-note-error" role="alert">
          This item could not be opened.
        </p>
      ) : null}
      {!item && !failed ? <p className="mv-sub">Opening…</p> : null}

      {item ? (
        <>
          <Fields item={item} entry={entry} usedBy={usedBy} />
          {type === "login" ? <Websites urls={Array.isArray(item.urls) ? (item.urls as string[]) : []} /> : null}
          <Note value={text(item.notes)} />
          {type === "login" ? <PasswordHistory id={id} dates={historyDates(item)} onChanged={onChanged} /> : null}
          <p className="mv-note">Edited {formatDate(updatedAt)}</p>
        </>
      ) : null}
    </PopupShell>
  );
}

/** When each old password was replaced, in Unix seconds. The passwords themselves are not in the view. */
function historyDates(item: Item): number[] {
  return Array.isArray(item.password_history) ? (item.password_history as { changed_at: number }[]).map((old) => old.changed_at) : [];
}

function Websites({ urls }: { urls: string[] }) {
  const say = useSay();
  if (urls.length === 0) return null;
  const heading = urls.length === 1 ? "Website" : "Websites";

  async function open(url: string, name: string) {
    say((await openWebsite(url)) ? `Opening ${name}…` : `Couldn’t open ${name}.`);
  }

  return (
    <section className="mv-card mv-sites" aria-label={heading}>
      <span className="mv-fieldrow-label">{heading}</span>
      {urls.map((saved, index) => {
        const { text: name, url, insecure, app } = describeWebsite(saved);
        return (
          <div key={index} className="mv-site">
            <span className="mv-row-text">
              <span className="mono">{name}</span>
              {insecure ? <span className="mv-site-warning">Not protected</span> : null}
              {app ? <span className="mv-note">Android app</span> : null}
            </span>
            {url ? (
              <Button variant="secondary" compact aria-label={`Open ${name}`} onClick={() => void open(url, name)}>
                Open
                <Icon name="external" size={16} />
              </Button>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

function Note({ value }: { value: string }) {
  const copy = useCopyValue();
  if (!value) return null;
  return (
    <div className="mv-card mv-fields">
      <FieldRow label="Note" value={value} onCopy={() => void copy("Note", value)} />
    </div>
  );
}

function Fields({ item, entry, usedBy }: { item: Item; entry: IndexEntry; usedBy: string[] }) {
  const copy = useCopyValue();
  const totp = useTotp(entry.id, entry.has_totp);
  const hosts = usedBy.length > 0 ? <FieldRow label="Used by" value={joinNames(usedBy)} /> : null;

  function field(label: string, value: string, options: { noun?: string; secret?: boolean; mono?: boolean; mask?: string } = {}) {
    const noun = options.noun ?? label.toLowerCase();
    const name = noun.charAt(0).toUpperCase() + noun.slice(1);
    return <FieldRow label={label} value={value} noun={noun} {...options} onCopy={() => void copy(name, value)} />;
  }

  switch (item.type) {
    case "login":
      return (
        <div className="mv-card mv-fields">
          {field("Email or username", text(item.username), { noun: "username" })}
          {field("Password", text(item.password), { secret: true })}
          {entry.has_totp && totp ? (
            <FieldRow label="One-time code" value={totp.code} onCopy={() => void copy("One-time code", totp.code)}>
              <TotpBadge code={totp.code} remainingSecs={totp.remaining_secs} period={totp.period} />
            </FieldRow>
          ) : null}
          {hosts}
        </div>
      );
    case "card": {
      const number = text(item.number);
      return (
        <div className="mv-card mv-fields">
          {field("Cardholder name", text(item.cardholder_name))}
          {field("Card number", number, { secret: true, mask: `•••• ${number.slice(-4)}` })}
          {field("Expiry", expiry(item), { mono: true })}
          {text(item.code) ? field("CVV", text(item.code), { noun: "CVV", secret: true, mask: "•••" }) : null}
          {text(item.pin) ? field("PIN", text(item.pin), { noun: "PIN", secret: true, mask: "••••" }) : null}
        </div>
      );
    }
    case "note":
      return <div className="mv-card mv-fields">{field("Note", text(item.content), { mono: true })}</div>;
    case "ssh_key":
      return (
        <div className="mv-card mv-fields">
          <FieldRow label="Key type" value={text(item.key_type)} />
          {field("Public key", text(item.public_key), { mono: true })}
          {hosts}
          <p className="mv-note">The private key stays in the MyVault desktop app and is never shown in the browser.</p>
        </div>
      );
    case "ssh_host":
      return (
        <div className="mv-card mv-fields">
          {field("Host", `${text(item.hostname)}:${String(item.port ?? 22)}`, { mono: true })}
          {field("Username", text(item.username), { mono: true })}
          <p className="mv-note">Open the MyVault desktop app to connect.</p>
        </div>
      );
    default:
      return <p className="mv-note">This kind of item can be opened in the MyVault desktop app.</p>;
  }
}
