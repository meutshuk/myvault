import { useState, type FormEvent } from "react";

import { Icon } from "../../components/Icon";
import { toMessage, type CardItem, type FolderEntry, type ItemPayload } from "../../lib/ipc";
import { cardProblem, formatExpiry, groupNumber, parseExpiry } from "./cardFields";
import { EditorBar, FieldCard, FolderCard, NoteCard, TitleCard } from "./ItemParts";
import "./editor.css";

type Props = {
  id: string | null;
  item: CardItem | null;
  folders?: FolderEntry[];
  onSave: (id: string | null, payload: ItemPayload) => Promise<void>;
  onCancel: () => void;
};

type SecretCellProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
};

/** A cell for a value that stays hidden until asked for, like the security code. */
function SecretCell({ id, label, value, onChange, placeholder }: SecretCellProps) {
  const [shown, setShown] = useState(false);
  const toggle = `${shown ? "Hide" : "Show"} ${label.toLowerCase()}`;
  return (
    <div className="field-cell">
      <div className="field-cell-row">
        <div className="field-cell-main">
          <label htmlFor={id} className="cell-label">
            {label}
          </label>
          <input
            id={id}
            className="cell-input mono"
            type={shown ? "text" : "password"}
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            placeholder={placeholder}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
        <button
          type="button"
          className="icon-btn is-small"
          aria-pressed={shown}
          aria-label={toggle}
          title={toggle}
          onClick={() => setShown((current) => !current)}
        >
          <Icon name={shown ? "eyeOff" : "eye"} size={16} />
        </button>
      </div>
    </div>
  );
}

export function CardForm({ id, item, folders = [], onSave, onCancel }: Props) {
  const editing = item !== null;
  const [name, setName] = useState(item?.name ?? "");
  const [favorite, setFavorite] = useState(item?.favorite ?? false);
  const [folderId, setFolderId] = useState<string | null>(item?.folder_id ?? null);
  const [cardholder, setCardholder] = useState(item?.cardholder_name ?? "");
  const [number, setNumber] = useState(groupNumber(item?.number ?? ""));
  const [expiry, setExpiry] = useState(formatExpiry(item?.exp_month ?? "", item?.exp_year ?? ""));
  const [code, setCode] = useState(item?.code ?? "");
  const [pin, setPin] = useState(item?.pin ?? "");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError("Give this item a title.");
      return;
    }
    const problem = cardProblem({ number, expiry, code, pin });
    const date = parseExpiry(expiry);
    if (problem || !date) {
      setError(problem ?? "Write the expiry date as MM/YY, such as 09/30.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(editing ? id : null, {
        type: "card",
        name: name.trim(),
        cardholder_name: cardholder.trim(),
        number,
        exp_month: date.month,
        exp_year: date.year,
        code: code.trim(),
        pin: pin.trim(),
        notes,
        favorite,
        folder_id: folderId,
      });
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="pane editor" onSubmit={submit}>
      <h1 className="visually-hidden">{editing ? "Edit credit card" : "New credit card"}</h1>
      <EditorBar
        onCancel={onCancel}
        submitLabel={editing ? "Save changes" : "Create credit card"}
        busy={busy}
        favorite={favorite}
        onToggleFavorite={() => setFavorite((current) => !current)}
      />
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      <TitleCard id="item-name" kind="Credit Card" value={name} onChange={setName} autoFocus />
      <FolderCard folders={folders} value={folderId} onChange={setFolderId} />

      <FieldCard>
        <div className="field-cell">
          <label htmlFor="card-holder" className="cell-label">
            Cardholder name
          </label>
          <input
            id="card-holder"
            className="cell-input"
            autoComplete="off"
            spellCheck={false}
            placeholder="Name on the card"
            value={cardholder}
            onChange={(event) => setCardholder(event.target.value)}
          />
        </div>
        <div className="field-cell">
          <label htmlFor="card-number" className="cell-label">
            Card number
          </label>
          <input
            id="card-number"
            className="cell-input mono"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            placeholder="1234 5678 9012 3456"
            value={number}
            onChange={(event) => setNumber(event.target.value)}
          />
        </div>
        <div className="field-cell-trio">
          <div className="field-cell">
            <label htmlFor="card-expiry" className="cell-label">
              Expiry
            </label>
            <input
              id="card-expiry"
              className="cell-input mono"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              placeholder="MM/YY"
              value={expiry}
              onChange={(event) => setExpiry(event.target.value)}
            />
          </div>
          <SecretCell id="card-code" label="CVV" value={code} onChange={setCode} placeholder="123" />
          <SecretCell id="card-pin" label="PIN" value={pin} onChange={setPin} placeholder="1234" />
        </div>
      </FieldCard>

      <NoteCard id="item-notes" value={notes} onChange={setNotes} />
    </form>
  );
}
