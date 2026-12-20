import { useEffect, useState, type FormEvent } from "react";

import { Button } from "../components/Button";
import { ErrorText } from "../components/ErrorText";
import { Icon } from "../components/Icon";
import { ItemGlyph } from "../components/ItemGlyph";
import {
  api,
  toMessage,
  type AutofillAsker,
  type AutofillCandidate,
  type AutofillCandidates,
  type AutofillRequest,
  type AutofillSaveOffer,
} from "../lib/ipc";

type Done = { onDone: () => void };

const CAUTION_TEXT: Record<NonNullable<AutofillAsker["caution"]>, string> = {
  insecure: "This page does not use https, so what is sent can be read on the network.",
  cross_origin: "This form belongs to a different site than the page around it.",
};

function Asker({ asker, verb = "fill in" }: { asker: AutofillAsker; verb?: string }) {
  return (
    <section className="card m-autofill-asker" aria-label="Who is asking">
      <p className="settings-help">{asker.kind === "web" ? `A page is asking to ${verb}` : `An app is asking to ${verb}`}</p>
      <p className="m-autofill-label mono">{asker.label}</p>
    </section>
  );
}

function Bar({ title, onCancel }: { title: string; onCancel: () => void }) {
  return (
    <header className="m-appbar">
      <button type="button" className="m-icon-btn" aria-label="Cancel" onClick={onCancel}>
        <Icon name="close" size={24} />
      </button>
      <h1 className="m-appbar-title">{title}</h1>
    </header>
  );
}

/** Which login goes into the app or page that asked. */
export function FillPicker({ request, onDone }: { request: AutofillRequest } & Done) {
  const [found, setFound] = useState<AutofillCandidates | null>(null);
  const [query, setQuery] = useState("");
  const [trusted, setTrusted] = useState(false);
  const [asking, setAsking] = useState<AutofillCandidate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .autofillCandidates(request, query.trim() || null)
      .then((loaded) => {
        if (active) setFound(loaded);
      })
      .catch((err) => {
        if (active) setError(toMessage(err));
      });
    return () => {
      active = false;
    };
  }, [request, query]);

  const caution = found?.asker.caution ?? null;
  const locked = caution !== null && !trusted;

  async function cancel() {
    await api.autofillCancel().catch(() => {});
    onDone();
  }

  async function fill(candidate: AutofillCandidate, remember: boolean) {
    setBusy(true);
    setError(null);
    try {
      if (remember) await api.autofillRememberApp(request, candidate.id);
      await api.autofillFill(request, candidate.id, trusted);
      onDone();
    } catch (err) {
      setError(toMessage(err));
      setAsking(null);
    } finally {
      setBusy(false);
    }
  }

  function pick(candidate: AutofillCandidate) {
    // A login that is not saved for this site or app gets a second look.
    if (candidate.matched === null) setAsking(candidate);
    else void fill(candidate, false);
  }

  const searching = query.trim().length > 0;
  const rows = searching ? found?.results ?? [] : found?.matches ?? [];

  return (
    <div className="m-shell">
      <Bar title="Fill a login" onCancel={() => void cancel()} />
      <main className="m-body m-autofill-body">
        <div className="m-screen">
          {found && <Asker asker={found.asker} />}
          {caution && (
            <div className="notice notice-danger" role="alert">
              <Icon name="shieldX" />
              <div>
                <p>{CAUTION_TEXT[caution]}</p>
                {!trusted && (
                  <Button variant="default" onClick={() => setTrusted(true)}>
                    Fill anyway
                  </Button>
                )}
              </div>
            </div>
          )}
          <label className="m-search">
            <Icon name="search" size={20} />
            <input
              type="search"
              placeholder="Search all logins"
              aria-label="Search all logins"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoComplete="off"
            />
          </label>
          {error && <ErrorText>{error}</ErrorText>}
          {found && rows.length === 0 && (
            <p className="muted m-empty">
              {searching
                ? "No logins match that search."
                : `No saved login for ${found.asker.label}. Search above to pick one.`}
            </p>
          )}
          <div className="m-rows">
            {rows.map((row) => (
              <button
                key={row.id}
                type="button"
                className="m-row"
                disabled={locked || busy}
                onClick={() => pick(row)}
              >
                <ItemGlyph type="login" icon={row.icon} />
                <span className="m-row-text">
                  <span className="m-row-name">{row.name}</span>
                  <span className="m-row-sub mono">{row.username || "No username"}</span>
                </span>
                <Icon name="chevronRight" size={20} />
              </button>
            ))}
          </div>
        </div>
      </main>
      {asking && found && (
        <div className="m-sheet" role="dialog" aria-modal="true" aria-label="Use another login">
          <p className="m-sheet-title">Use “{asking.name}” for {found.asker.label}?</p>
          <p className="settings-help">It is not saved for {found.asker.kind === "app" ? "this app" : "this site"}.</p>
          <Button variant="primary" size="large" disabled={busy} onClick={() => void fill(asking, false)}>
            Fill once
          </Button>
          {found.asker.kind === "app" && (
            <Button size="large" disabled={busy} onClick={() => void fill(asking, true)}>
              Fill and remember this app
            </Button>
          )}
          <Button variant="link" onClick={() => setAsking(null)}>
            Back
          </Button>
        </div>
      )}
    </div>
  );
}

/** A login typed in another app: save it, or update the one already there. */
export function SaveLogin({ offer, onDone }: { offer: AutofillSaveOffer } & Done) {
  const [name, setName] = useState(offer.suggested_name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(updateId: string | null, event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.autofillSaveConfirm(name, updateId);
      onDone();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    await api.autofillCancel().catch(() => {});
    onDone();
  }

  return (
    <div className="m-shell">
      <Bar title="Save this login?" onCancel={() => void skip()} />
      <main className="m-body m-autofill-body">
        <form className="m-screen" onSubmit={(event) => void save(null, event)}>
          <Asker asker={offer.asker} verb="save a login for" />
          <p className="settings-help">
            Username: <span className="mono">{offer.username || "none"}</span>
          </p>
          {offer.existing.length > 0 && (
            <section className="m-rows" aria-label="Update an existing login">
              <p className="m-list-heading">Update the saved password</p>
              {offer.existing.map((row) => (
                <button key={row.id} type="button" className="m-row" disabled={busy} onClick={() => void save(row.id)}>
                  <ItemGlyph type="login" icon={row.icon} />
                  <span className="m-row-text">
                    <span className="m-row-name">Update {row.name}</span>
                    <span className="m-row-sub mono">{row.username}</span>
                  </span>
                  <Icon name="chevronRight" size={20} />
                </button>
              ))}
            </section>
          )}
          <label className="field">
            <span className="field-label">Name for a new login</span>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} />
          </label>
          {error && <ErrorText>{error}</ErrorText>}
          <Button variant="primary" size="large" type="submit" disabled={busy || name.trim() === ""}>
            Save as new login
          </Button>
          <Button variant="link" onClick={() => void skip()}>
            Not now
          </Button>
        </form>
      </main>
    </div>
  );
}
