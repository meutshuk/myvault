import { useEffect, useState, type FormEvent } from "react";

import { Button, Icon, PopupShell, ScreenHeader, SecretField, TextField } from "../../ui";
import { suggestedSiteName } from "../activeTab";
import { siteNameFor } from "../../background/siteName";
import { IpcError, describeError, send, type IndexEntry } from "../ipc";
import { splitExpiry, strengthLabel } from "../items";
import type { Kind } from "./NewItem";

type Props = {
  /** The item being changed, or null for a new one. */
  id: string | null;
  kind: Kind;
  folders: IndexEntry[];
  /** The page address to start a new login with. */
  prefillUrl?: string;
  /** A password to start a new login with, from the generator. */
  prefillPassword?: string;
  /** The page the popup was opened on, offered as "From active tab". */
  tabUrl: string | null;
  onBack: () => void;
  onSaved: (id: string) => void;
};

type Form = {
  name: string;
  folder_id: string;
  username: string;
  password: string;
  totp: string;
  url: string;
  notes: string;
  cardholder_name: string;
  number: string;
  expiry: string;
  code: string;
  content: string;
};

const EMPTY: Form = {
  name: "", folder_id: "", username: "", password: "", totp: "", url: "", notes: "",
  cardholder_name: "", number: "", expiry: "", code: "", content: "",
};

const TITLES: Record<Kind, string> = { login: "Login", card: "Card", note: "Secure Note" };
const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function Editor({ id, kind, folders, prefillUrl, prefillPassword, tabUrl, onBack, onSaved }: Props) {
  const [form, setForm] = useState<Form>(() => ({
    ...EMPTY,
    password: prefillPassword ?? "",
    url: prefillUrl ?? "",
    name: prefillUrl ? siteNameFor(prefillUrl) : "",
  }));
  const [otherUrls, setOtherUrls] = useState<string[]>([]);
  const [loading, setLoading] = useState(id !== null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [bits, setBits] = useState<number | null>(null);

  // A new login for the open page starts named after its domain; once the page says what it
  // calls itself, use that, unless the person has already typed a name of their own.
  useEffect(() => {
    if (id !== null || !prefillUrl) return;
    const start = siteNameFor(prefillUrl);
    let live = true;
    void suggestedSiteName(prefillUrl).then((name) => {
      if (live) setForm((current) => (current.name === start ? { ...current, name } : current));
    });
    return () => {
      live = false;
    };
  }, [id, prefillUrl]);

  useEffect(() => {
    if (id === null) return;
    let live = true;
    send<Record<string, unknown>>({ type: "view", id })
      .then((item) => {
        if (!live) return;
        const urls = Array.isArray(item.urls) ? (item.urls as string[]) : [];
        setOtherUrls(urls.slice(1));
        setForm({
          ...EMPTY,
          name: text(item.name),
          folder_id: text(item.folder_id),
          username: text(item.username),
          password: text(item.password),
          totp: text(item.totp),
          url: urls[0] ?? "",
          notes: text(item.notes),
          cardholder_name: text(item.cardholder_name),
          number: text(item.number),
          expiry: text(item.exp_month) ? `${text(item.exp_month)} / ${text(item.exp_year).slice(-2)}` : "",
          code: text(item.code),
          content: text(item.content),
        });
        setLoading(false);
      })
      .catch(() => {
        if (live) {
          setError(describeError("error"));
          setLoading(false);
        }
      });
    return () => {
      live = false;
    };
  }, [id]);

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

  const set = (key: keyof Form) => (value: string) => setForm((current) => ({ ...current, [key]: value }));

  async function generate() {
    const result = await send<{ password: string }>({
      type: "generate_password",
      options: { length: 20, uppercase: true, lowercase: true, digits: true, symbols: true },
    }).catch(() => null);
    if (result) set("password")(result.password);
  }

  function fieldsToSave(totp: string): Record<string, unknown> {
    const folder_id = form.folder_id || null;
    if (kind === "login") {
      const first = form.url.trim();
      return {
        type: "login", name: form.name.trim(), folder_id, username: form.username, password: form.password,
        urls: first ? [first, ...otherUrls] : otherUrls, notes: form.notes, totp,
      };
    }
    if (kind === "card") {
      return {
        type: "card", name: form.name.trim(), folder_id, cardholder_name: form.cardholder_name,
        number: form.number, ...splitExpiry(form.expiry), code: form.code, notes: form.notes,
      };
    }
    return { type: "note", name: form.name.trim(), folder_id, content: form.content };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!form.name.trim()) {
      setError("Give this item a name.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      let totp = "";
      if (kind === "login" && form.totp.trim()) {
        totp = (await send<{ secret: string }>({ type: "check_totp", secret: form.totp })).secret;
      }
      const fields = fieldsToSave(totp);
      if (id === null) {
        const created = await send<{ id: string }>({ type: "create", fields });
        onSaved(created.id);
      } else {
        const edit = { ...fields };
        delete edit.type; // an item never changes its kind
        await send({ type: "update", id, edit });
        onSaved(id);
      }
    } catch (failure) {
      setError(describeError(failure instanceof IpcError ? failure.code : "error"));
    } finally {
      setSaving(false);
    }
  }

  const title = `${id === null ? "New" : "Edit"} ${TITLES[kind]}`;
  const folderSelect = (
    <label className="mv-field">
      <span className="mv-field-label">Vault folder</span>
      <select className="mv-select mv-select-wide" value={form.folder_id} onChange={(event) => set("folder_id")(event.target.value)}>
        <option value="">No folder</option>
        {folders.map((folder) => (
          <option key={folder.id} value={folder.id}>
            {folder.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <PopupShell
      header={
        <ScreenHeader
          title={title}
          onBack={onBack}
          action={
            <Button compact icon="check" type="submit" form="mv-editor" disabled={saving || loading}>
              {saving ? "Saving…" : "Save"}
            </Button>
          }
        />
      }
    >
      {loading ? (
        <p className="mv-sub">Opening…</p>
      ) : (
        <form id="mv-editor" className="mv-stack" onSubmit={submit} noValidate>
          <div className="mv-card mv-stack">
            <TextField label={kind === "card" ? "Card label" : "Item name"} value={form.name} onChange={set("name")} placeholder={kind === "card" ? "e.g. Corporate Visa" : "e.g. GitHub, AWS Console"} autoFocus />
            {folderSelect}
          </div>

          {kind === "login" ? (
            <>
              <div className="mv-card mv-stack">
                <TextField label="Username or email" value={form.username} onChange={set("username")} autoComplete="off" spellCheck={false} />
                <SecretField
                  label="Password"
                  value={form.password}
                  onChange={set("password")}
                  autoComplete="new-password"
                  labelAction={
                    <button type="button" className="mv-link-inline" onClick={generate}>
                      <Icon name="generate" size={13} /> Generate
                    </button>
                  }
                  hint={form.password && bits !== null ? `Strength: ${strengthLabel(bits)}` : undefined}
                />
                <TextField label="2FA secret key (TOTP)" value={form.totp} onChange={set("totp")} placeholder="JBSWY3DPEHPK3PXP" mono spellCheck={false} autoComplete="off" />
              </div>
              <div className="mv-card mv-stack">
                <TextField
                  label="Website URL"
                  value={form.url}
                  onChange={set("url")}
                  type="url"
                  autoComplete="off"
                  spellCheck={false}
                  labelAction={
                    tabUrl && form.url !== tabUrl ? (
                      <button type="button" className="mv-link-inline" onClick={() => set("url")(tabUrl)}>
                        From active tab
                      </button>
                    ) : null
                  }
                />
              </div>
            </>
          ) : null}

          {kind === "card" ? (
            <div className="mv-card mv-stack">
              <TextField label="Cardholder name" value={form.cardholder_name} onChange={set("cardholder_name")} autoComplete="off" />
              <SecretField label="Card number" value={form.number} onChange={set("number")} autoComplete="off" icon="lock" placeholder="4532 •••• •••• 4821" inputMode="numeric" />
              <div className="mv-two">
                <TextField label="Expiration" value={form.expiry} onChange={set("expiry")} placeholder="08 / 28" inputMode="numeric" autoComplete="off" mono />
                <SecretField label="Security code" value={form.code} onChange={set("code")} autoComplete="off" icon="lock" placeholder="•••" />
              </div>
            </div>
          ) : null}

          {kind === "note" ? (
            <div className="mv-card mv-stack">
              <label className="mv-field">
                <span className="mv-field-label">Note</span>
                <textarea className="mv-textarea" rows={7} value={form.content} onChange={(event) => set("content")(event.target.value)} />
              </label>
            </div>
          ) : null}

          {kind !== "note" ? (
            <div className="mv-card mv-stack">
              <label className="mv-field">
                <span className="mv-field-label">Notes</span>
                <textarea className="mv-textarea" rows={3} value={form.notes} onChange={(event) => set("notes")(event.target.value)} />
              </label>
            </div>
          ) : null}

          {error ? (
            <p className="mv-note mv-note-error" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      )}
    </PopupShell>
  );
}
