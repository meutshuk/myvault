import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";

import { siteNameFor } from "../../background/siteName";
import { Button, PopupShell, ScreenHeader } from "../../ui";
import { hostOf, suggestedSiteName } from "../activeTab";
import { AreaCell, FolderCell, SecretCell, TextCell, WebsitesCell } from "../fields";
import { IpcError, describeError, send, type IndexEntry } from "../ipc";
import { splitExpiry, strengthLabel } from "../items";
import { useReportUnsaved } from "../unsaved";
import type { Kind } from "./Vault";

type Form = {
  name: string;
  folder_id: string;
  username: string;
  password: string;
  totp: string;
  /** One line each, always at least one. */
  urls: string[];
  notes: string;
  cardholder_name: string;
  number: string;
  expiry: string;
  code: string;
  content: string;
};

const EMPTY: Form = {
  name: "", folder_id: "", username: "", password: "", totp: "", urls: [""], notes: "",
  cardholder_name: "", number: "", expiry: "", code: "", content: "",
};

const TITLES: Record<Kind, string> = { login: "login", card: "credit card", note: "secure note" };
const text = (value: unknown): string => (typeof value === "string" ? value : "");

function formOf(item: Record<string, unknown>): Form {
  const urls = Array.isArray(item.urls) ? (item.urls as string[]) : [];
  return {
    name: text(item.name),
    folder_id: text(item.folder_id),
    username: text(item.username),
    password: text(item.password),
    totp: text(item.totp),
    urls: urls.length > 0 ? urls : [""],
    notes: text(item.notes),
    cardholder_name: text(item.cardholder_name),
    number: text(item.number),
    expiry: text(item.exp_month) ? `${text(item.exp_month).padStart(2, "0")} / ${text(item.exp_year).slice(-2)}` : "",
    code: text(item.code),
    content: text(item.content),
  };
}

type Props = {
  /** The item being changed, or null for a new one. */
  id: string | null;
  kind: Kind;
  folders: IndexEntry[];
  /** The page address to start a new login with. */
  prefillUrl?: string;
  /** A password to start a new login with, from the generator. */
  prefillPassword?: string;
  /** The page the popup was opened on, offered as one more website. */
  tabUrl: string | null;
  onCancel: () => void;
  onSaved: (id: string, name: string) => void | Promise<void>;
};

/** Makes a new item, or loads one and changes it. */
export function Editor({ id, ...props }: Props) {
  const [loaded, setLoaded] = useState<Form | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (id === null) return;
    let live = true;
    send<Record<string, unknown>>({ type: "view", id })
      .then((item) => live && setLoaded(formOf(item)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [id]);

  if (id === null) return <EditorForm id={null} opened={EMPTY} {...props} />;
  if (loaded) return <EditorForm id={id} opened={loaded} {...props} />;
  return (
    <PopupShell header={<ScreenHeader title={`Edit ${TITLES[props.kind]}`} onBack={props.onCancel} />}>
      {failed ? (
        <p className="mv-note mv-note-error" role="alert">
          This item could not be opened.
        </p>
      ) : (
        <p className="mv-sub">Opening…</p>
      )}
    </PopupShell>
  );
}

function EditorForm({ id, kind, opened, folders, prefillUrl, prefillPassword, tabUrl, onCancel, onSaved }: Props & { opened: Form }) {
  // What the editor starts with counts as saved, except a password the generator just made.
  const [start] = useState<Form>(() => (prefillUrl ? { ...opened, urls: [prefillUrl] } : opened));
  const [form, setForm] = useState<Form>(() => ({ ...start, password: prefillPassword ?? start.password }));
  const [typedName, setTypedName] = useState<string | null>(null);
  const [suggested, setSuggested] = useState(() => (prefillUrl ? siteNameFor(prefillUrl) : start.name));
  const [error, setError] = useState<string | null>(null);
  const [totpError, setTotpError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [bits, setBits] = useState<number | null>(null);
  const name = typedName ?? suggested;

  // A new login for the open page starts named after its domain; once the page says what it
  // calls itself, that is used, unless the person has already typed a name of their own.
  useEffect(() => {
    if (id !== null || !prefillUrl) return;
    let live = true;
    void suggestedSiteName(prefillUrl).then((found) => live && setSuggested(found));
    return () => {
      live = false;
    };
  }, [id, prefillUrl]);

  useEffect(() => {
    if (kind !== "login" || !form.password) return;
    let live = true;
    send<{ bits: number }>({ type: "password_strength", password: form.password })
      .then((result) => live && setBits(result.bits))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [kind, form.password]);

  const set = <K extends keyof Form>(key: K) => (value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));

  async function generate() {
    const result = await send<{ password: string }>({
      type: "generate_password",
      options: { length: 20, uppercase: true, lowercase: true, digits: true, symbols: true },
    }).catch(() => null);
    if (result) set("password")(result.password);
  }

  function fieldsToSave(totp: string): Record<string, unknown> {
    const shared = { name: name.trim(), folder_id: form.folder_id || null };
    if (kind === "login") {
      const urls = form.urls.map((url) => url.trim()).filter(Boolean);
      return { type: "login", ...shared, username: form.username, password: form.password, urls, notes: form.notes, totp };
    }
    if (kind === "card") {
      return {
        type: "card", ...shared, cardholder_name: form.cardholder_name,
        number: form.number, ...splitExpiry(form.expiry), code: form.code, notes: form.notes,
      };
    }
    return { type: "note", ...shared, content: form.content };
  }

  async function save(): Promise<boolean> {
    if (saving) return false;
    setError(null);
    setTotpError(null);
    if (!name.trim()) {
      setError("Give this item a name.");
      return false;
    }
    setSaving(true);
    try {
      let totp = "";
      if (kind === "login" && form.totp.trim()) {
        totp = (await send<{ secret: string }>({ type: "check_totp", secret: form.totp })).secret;
      }
      const fields = fieldsToSave(totp);
      if (id === null) {
        const created = await send<{ id: string }>({ type: "create", fields });
        await onSaved(created.id, name.trim());
      } else {
        const edit = { ...fields };
        delete edit.type; // an item never changes its kind
        await send({ type: "update", id, edit });
        await onSaved(id, name.trim());
      }
      return true;
    } catch (failure) {
      const code = failure instanceof IpcError ? failure.code : "error";
      if (code === "invalid_totp") setTotpError(describeError(code));
      else setError(describeError(code));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const changed = JSON.stringify(form) !== JSON.stringify(start) || (typedName !== null && typedName !== start.name);
  useReportUnsaved({ dirty: changed, name, save });

  function submit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  // Escape closes the whole popup by default, and with it everything typed here.
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onCancel();
  }

  const host = tabUrl ? hostOf(tabUrl) : null;
  const offered = tabUrl && !form.urls.some((url) => hostOf(url.trim()) === host) ? { url: tabUrl, name: `Add ${host}` } : null;

  return (
    <form className="mv-popup" onSubmit={submit} onKeyDown={onKeyDown} noValidate>
      <header className="mv-header mv-editorbar">
        <Button variant="secondary" compact onClick={onCancel}>
          Cancel
        </Button>
        <h1 className="mv-screen-title">
          {id === null ? "New" : "Edit"} {TITLES[kind]}
        </h1>
        <Button compact type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </header>
      <main className="mv-body">
        {error ? (
          <p className="mv-note mv-note-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mv-card mv-cells">
          <TextCell label="Name" heading placeholder="Give it a name" value={name} onChange={setTypedName} autoFocus={id === null} />
        </div>

        <div className="mv-card mv-cells">
          {kind === "login" ? (
            <>
              <TextCell label="Email or username" placeholder="you@example.com" value={form.username} onChange={set("username")} />
              <SecretCell
                label="Password"
                noun="password"
                autoComplete="new-password"
                placeholder="Enter or generate one"
                value={form.password}
                onChange={set("password")}
                hint={form.password && bits !== null ? `Strength: ${strengthLabel(bits)}` : undefined}
              >
                <Button variant="secondary" compact icon="generate" aria-label="Generate password" onClick={() => void generate()}>
                  Generate
                </Button>
              </SecretCell>
              <SecretCell
                label="2FA secret key or otpauth:// link"
                noun="2FA secret"
                placeholder="Paste the secret key or link"
                value={form.totp}
                onChange={(value) => {
                  set("totp")(value);
                  setTotpError(null);
                }}
                error={totpError ?? undefined}
              />
              <WebsitesCell urls={form.urls} onChange={set("urls")} suggestion={offered} />
            </>
          ) : null}

          {kind === "card" ? (
            <>
              <TextCell label="Cardholder name" placeholder="Name on the card" value={form.cardholder_name} onChange={set("cardholder_name")} />
              <SecretCell label="Card number" noun="card number" placeholder="1234 5678 9012 3456" inputMode="numeric" value={form.number} onChange={set("number")} />
              <div className="mv-cells-two">
                <TextCell label="Expiry" mono placeholder="MM / YY" inputMode="numeric" value={form.expiry} onChange={set("expiry")} />
                <SecretCell label="CVV" noun="CVV" placeholder="123" inputMode="numeric" value={form.code} onChange={set("code")} />
              </div>
            </>
          ) : null}

          {kind === "note" ? (
            <AreaCell label="Note" mono rows={9} placeholder="Write recovery codes or anything private…" value={form.content} onChange={set("content")} />
          ) : (
            <AreaCell label="Note" rows={3} placeholder="Anything else to remember" value={form.notes} onChange={set("notes")} />
          )}
          <FolderCell folders={folders} value={form.folder_id} onChange={set("folder_id")} />
        </div>
      </main>
    </form>
  );
}
