import { useState, type FormEvent } from "react";

import { IconButton } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { toMessage, type CardItem, type FolderEntry, type ItemPayload } from "../../lib/ipc";
import { cardProblem, formatExpiry, groupNumber, parseExpiry } from "./cardFields";
import { useReportUnsaved } from "../../lib/unsaved";
import { EditorBar, FieldCard, FolderField, NameCard, NoteField } from "../../components/ItemParts";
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
        <IconButton
          icon={shown ? "eyeOff" : "eye"}
          label={toggle}
          size="small"
          iconSize={16}
          aria-pressed={shown}
          onClick={() => setShown((current) => !current)}
        />
      </div>
    </div>
  );
}

export function CardForm({ id, item, folders = [], onSave, onCancel }: Props) {
  const editing = item !== null;
  const [name, setName] = useState(item?.name ?? "");
  const [folderId, setFolderId] = useState<string | null>(item?.folder_id ?? null);
  const [cardholder, setCardholder] = useState(item?.cardholder_name ?? "");
  const [number, setNumber] = useState(groupNumber(item?.number ?? ""));
  const [expiry, setExpiry] = useState(formatExpiry(item?.exp_month ?? "", item?.exp_year ?? ""));
  const [code, setCode] = useState(item?.code ?? "");
  const [pin, setPin] = useState(item?.pin ?? "");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(): Promise<boolean> {
    if (name.trim().length === 0) {
      setError("Give this item a name.");
      return false;
    }
    const problem = cardProblem({ number, expiry, code, pin });
    const date = parseExpiry(expiry);
    if (problem || !date) {
      setError(problem ?? "Write the expiry date as MM/YY, such as 09/30.");
      return false;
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
        favorite: item?.favorite ?? false,
        folder_id: folderId,
      });
      return true;
    } catch (err) {
      setError(toMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  useReportUnsaved([name, folderId, cardholder, number, expiry, code, pin, notes], name, save);

  function submit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  return (
    <form className="pane editor" onSubmit={submit}>
      <EditorBar title={editing ? "Edit credit card" : "New credit card"} onCancel={onCancel} busy={busy} />
      {error && <ErrorText>{error}</ErrorText>}

      <NameCard id="item-name" value={name} onChange={setName} autoFocus={!editing} />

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
        <NoteField id="item-notes" value={notes} onChange={setNotes} />
        <FolderField folders={folders} value={folderId} onChange={setFolderId} />
      </FieldCard>
    </form>
  );
}
