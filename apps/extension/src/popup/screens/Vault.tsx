import { useEffect, useMemo, useState } from "react";

import { Button, Chip, Icon, IconButton, ListRow, TotpBadge } from "../../ui";
import { activeTabUrl, hostOf } from "../activeTab";
import { AutofillNotice } from "../autofill";
import { HostAccess } from "../HostAccess";
import { copyText } from "../clipboard";
import { useAutofill, useTotp } from "../hooks";
import { send, type IndexEntry } from "../ipc";
import { TYPE_ICON, describeEntry, visibleItems } from "../items";

type Props = {
  items: IndexEntry[];
  onOpen: (id: string) => void;
};

export function Vault({ items, onOpen }: Props) {
  const [query, setQuery] = useState("");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [tabUrl, setTabUrl] = useState<string | null>(null);
  const [matches, setMatches] = useState<IndexEntry[]>([]);

  useEffect(() => {
    let live = true;
    activeTabUrl().then(async (url) => {
      if (!live) return;
      setTabUrl(url);
      if (!url) return;
      const found = await send<IndexEntry[]>({ type: "matches", url }).catch(() => []);
      if (live) setMatches(found.filter((entry) => entry.item_type === "login"));
    });
    return () => {
      live = false;
    };
  }, [items]);

  const folders = useMemo(() => items.filter((entry) => entry.item_type === "folder"), [items]);
  const shown = useMemo(() => visibleItems(items, query, folderId), [items, query, folderId]);
  const total = items.filter((entry) => entry.item_type !== "folder").length;

  return (
    <>
      <HostAccess />
      <div className="mv-search">
        <Icon name="search" size={16} className="mv-input-icon" />
        <input
          type="search"
          className="mv-input"
          placeholder="Search logins, cards, or notes..."
          aria-label="Search the vault"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {tabUrl && matches.length > 0 ? (
        <section className="mv-stack" aria-label="Current site match">
          <div className="mv-section-head">
            <span>Current tab</span>
            <span className="mono">{hostOf(tabUrl)}</span>
          </div>
          {matches.slice(0, 3).map((entry) => (
            <MatchCard key={entry.id} entry={entry} onOpen={onOpen} />
          ))}
        </section>
      ) : null}

      <section className="mv-stack" aria-label="Vault items">
        <div className="mv-section-head">
          <span>{query || folderId ? `${shown.length} of ${total}` : `All items (${total})`}</span>
          {folders.length > 0 ? (
            <select
              className="mv-select"
              aria-label="Folder"
              value={folderId ?? ""}
              onChange={(event) => setFolderId(event.target.value || null)}
            >
              <option value="">All folders</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        {shown.length === 0 ? (
          <p className="mv-empty">{total === 0 ? "Your vault is empty. Add an item with + New." : "Nothing matches."}</p>
        ) : (
          shown.map((entry) => (
            <ListRow
              key={entry.id}
              icon={TYPE_ICON[entry.item_type] ?? "note"}
              image={entry.icon}
              title={entry.name}
              subtitle={describeEntry(entry)}
              onClick={() => onOpen(entry.id)}
              trailing={entry.favorite ? <Icon name="starFill" size={16} className="mv-star" /> : undefined}
            />
          ))
        )}
      </section>
    </>
  );
}

function MatchCard({ entry, onOpen }: { entry: IndexEntry; onOpen: (id: string) => void }) {
  const totp = useTotp(entry.id, entry.has_totp);
  const [copied, setCopied] = useState<string | null>(null);
  const autofill = useAutofill();

  async function copy(what: "username" | "password") {
    const view = await send<{ username?: string; password?: string }>({ type: "view", id: entry.id }).catch(() => null);
    const value = view?.[what];
    if (value !== undefined && (await copyText(value))) {
      setCopied(what);
      setTimeout(() => setCopied((current) => (current === what ? null : current)), 1500);
    }
  }

  return (
    <div className="mv-card mv-match">
      <ListRow icon="login" image={entry.icon} title={entry.name} subtitle={entry.username ?? undefined} onClick={() => onOpen(entry.id)} />
      <Button icon="autofill" onClick={() => void autofill.run(entry.id)}>
        Autofill
      </Button>
      <AutofillNotice failure={autofill.failure} />
      <div className="mv-chips">
        <Chip icon={copied === "username" ? "check" : "user"} label={copied === "username" ? "Copied" : "User"} title={`Copy username of ${entry.name}`} onClick={() => copy("username")} />
        <Chip icon={copied === "password" ? "check" : "key"} label={copied === "password" ? "Copied" : "Pass"} title={`Copy password of ${entry.name}`} onClick={() => copy("password")} />
        {totp ? (
          <TotpBadge code={totp.code} remainingSecs={totp.remaining_secs} period={totp.period} onCopy={() => void copyText(totp.code)} />
        ) : null}
      </div>
    </div>
  );
}

export function VaultActions({ onNew, onLock }: { onNew: () => void; onLock: () => void }) {
  return (
    <>
      <IconButton icon="external" label="Open in a window" onClick={popOut} />
      <IconButton icon="lock" label="Lock vault" onClick={onLock} />
      <button type="button" className="mv-btn mv-btn-primary mv-btn-compact" onClick={onNew}>
        <Icon name="plus" size={14} />
        New
      </button>
    </>
  );
}

async function popOut() {
  const { browser } = await import("wxt/browser");
  await browser.windows.create({ url: browser.runtime.getURL("/popup.html"), type: "popup", width: 400, height: 640 });
  window.close();
}
