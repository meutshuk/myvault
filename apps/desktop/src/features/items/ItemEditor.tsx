import { useState, type FormEvent } from "react";
import { api, toMessage, type ItemPayload } from "../../lib/ipc";

type Props = {
  id: string | null;
  item: ItemPayload | null;
  initialType?: "login" | "note";
  onSave: (id: string | null, payload: ItemPayload) => Promise<void>;
  onCancel: () => void;
};

export function ItemEditor({ id, item, initialType = "login", onSave, onCancel }: Props) {
  const editing = item !== null;
  const startingType: "login" | "note" =
    item && (item.type === "login" || item.type === "note") ? item.type : initialType;
  const [type, setType] = useState<"login" | "note">(startingType);
  const [name, setName] = useState(item?.name ?? "");
  const [username, setUsername] = useState(item?.type === "login" ? item.username : "");
  const [password, setPassword] = useState(item?.type === "login" ? item.password : "");
  const [urls, setUrls] = useState(item?.type === "login" ? item.urls.join("\n") : "");
  const [notes, setNotes] = useState(item?.type === "login" ? item.notes : "");
  const [content, setContent] = useState(item?.type === "note" ? item.content : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function buildPayload(): ItemPayload {
    if (type === "note") {
      return { type: "note", name: name.trim(), content };
    }
    return {
      type: "login",
      name: name.trim(),
      username,
      password,
      urls: urls
        .split(/[\n,]/)
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
      notes,
    };
  }

  async function generatePassword() {
    setError(null);
    try {
      const generated = await api.generatePassword({
        length: 20,
        uppercase: true,
        lowercase: true,
        digits: true,
        symbols: true,
      });
      setPassword(generated);
    } catch (err) {
      setError(toMessage(err));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError("Give this item a name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(editing ? id : null, buildPayload());
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="editor" onSubmit={submit}>
      <h2 className="detail-title">{editing ? "Edit item" : "New item"}</h2>

      {!editing && (
        <>
          <label htmlFor="item-type">Kind</label>
          <select
            id="item-type"
            className="input"
            value={type}
            onChange={(event) => setType(event.target.value as "login" | "note")}
          >
            <option value="login">Login</option>
            <option value="note">Secure note</option>
          </select>
        </>
      )}

      <label htmlFor="item-name">Name</label>
      <input
        id="item-name"
        className="input"
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />

      {type === "login" ? (
        <>
          <label htmlFor="item-username">Username</label>
          <input
            id="item-username"
            className="input"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />

          <label htmlFor="item-password">Password</label>
          <div className="inline-field">
            <input
              id="item-password"
              className="input mono"
              type="text"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button type="button" className="btn" onClick={generatePassword}>
              Generate
            </button>
          </div>

          <label htmlFor="item-urls">URLs</label>
          <textarea
            id="item-urls"
            className="textarea"
            value={urls}
            placeholder="One per line"
            onChange={(event) => setUrls(event.target.value)}
          />

          <label htmlFor="item-notes">Notes</label>
          <textarea
            id="item-notes"
            className="textarea"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </>
      ) : (
        <>
          <label htmlFor="item-content">Content</label>
          <textarea
            id="item-content"
            className="textarea"
            value={content}
            onChange={(event) => setContent(event.target.value)}
          />
        </>
      )}

      {error && <p className="error-text">{error}</p>}

      <div className="editor-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {editing ? "Save item" : "Add item"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
