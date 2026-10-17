import { useCallback, useEffect, useMemo, useState } from "react";

import {
  api,
  onMenu,
  onSyncCompleted,
  toMessage,
  type ItemIndexEntry,
  type ItemPayload,
  type Settings,
  type SshHostItem,
  type SshKeyItem,
} from "../../lib/ipc";
import { ItemDetail } from "../items/ItemDetail";
import { ItemEditor } from "../items/ItemEditor";
import { ItemList, type SshSubFilter } from "../items/ItemList";
import { ImpexPanel } from "../impex/ImpexPanel";
import { SettingsPanel } from "../settings/SettingsPanel";
import { AccountPanel } from "../sync/AccountPanel";
import { HostForm } from "../ssh/HostForm";
import { HostKeyDialog } from "../ssh/HostKeyDialog";
import { KeyForm } from "../ssh/KeyForm";
import { TerminalView } from "../terminal/TerminalView";
import { useSessions } from "../terminal/useSessions";
import { Rail, type Filter } from "./Rail";

type View =
  | { mode: "detail" }
  | { mode: "chooser" }
  | { mode: "editor"; id: string | null; item: ItemPayload | null; initialType: "login" | "note" }
  | { mode: "key"; id: string | null; item: SshKeyItem | null }
  | { mode: "host"; id: string | null; item: SshHostItem | null }
  | { mode: "account" }
  | { mode: "impex" }
  | { mode: "settings" };

type Props = {
  settings: Settings | null;
  onLocked: () => void;
};

const DEFAULT_SETTINGS: Settings = {
  auto_lock_secs: 300,
  clipboard_clear_secs: 45,
  auto_sync_secs: 60,
};

export function VaultShell({ settings, onLocked }: Props) {
  const [items, setItems] = useState<ItemIndexEntry[]>([]);
  const [requestedId, setRequestedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sshSubFilter, setSshSubFilter] = useState<SshSubFilter>("all");
  const [view, setView] = useState<View>({ mode: "detail" });
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"vault" | "terminal">("vault");
  const effectiveSettings = settings ?? DEFAULT_SETTINGS;
  const sessions = useSessions();

  useEffect(() => {
    let active = true;
    api
      .itemList()
      .then((loaded) => {
        if (active) setItems(loaded);
      })
      .catch((err) => {
        if (active) setError(toMessage(err));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void api.syncNow?.()?.catch?.(() => {});
    const handleFocus = () => {
      void api.syncNow?.()?.catch?.(() => {});
    };
    window.addEventListener("focus", handleFocus);
    return () => {
      window.removeEventListener("focus", handleFocus);
    };
  }, []);

  const loadItems = useCallback(async () => {
    try {
      setItems(await api.itemList());
    } catch (err) {
      setError(toMessage(err));
    }
  }, []);

  useEffect(() => {
    const unlisten = onSyncCompleted(() => {
      void loadItems();
    });
    return () => {
      unlisten.then((off) => off());
    };
  }, [loadItems]);

  const selectedId = useMemo(() => {
    if (requestedId && items.some((item) => item.id === requestedId)) {
      return requestedId;
    }
    return items[0]?.id ?? null;
  }, [items, requestedId]);

  const counts = useMemo(
    () => ({
      all: items.length,
      login: items.filter((item) => item.item_type === "login").length,
      note: items.filter((item) => item.item_type === "note").length,
      ssh: items.filter(
        (item) => item.item_type === "ssh_key" || item.item_type === "ssh_host",
      ).length,
    }),
    [items],
  );

  const sshCounts = useMemo(() => {
    const hosts = items.filter((item) => item.item_type === "ssh_host").length;
    const keys = items.filter((item) => item.item_type === "ssh_key").length;
    return { all: hosts + keys, hosts, keys };
  }, [items]);

  const visibleItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === "ssh") {
        if (sshSubFilter === "host" && item.item_type !== "ssh_host") return false;
        if (sshSubFilter === "key" && item.item_type !== "ssh_key") return false;
        if (sshSubFilter === "all" && item.item_type !== "ssh_key" && item.item_type !== "ssh_host")
          return false;
      } else if (filter !== "all" && item.item_type !== filter) {
        return false;
      }
      if (!needle) return true;
      return (
        item.name.toLowerCase().includes(needle) ||
        (item.username?.toLowerCase().includes(needle) ?? false) ||
        (item.subtitle?.toLowerCase().includes(needle) ?? false)
      );
    });
  }, [items, filter, sshSubFilter, query]);

  const lock = useCallback(async () => {
    try {
      await api.vaultLock();
    } finally {
      onLocked();
    }
  }, [onLocked]);

  useEffect(() => {
    const unlisten = onMenu((action) => {
      switch (action) {
        case "new-login":
          setView({ mode: "editor", id: null, item: null, initialType: "login" });
          break;
        case "new-note":
          setView({ mode: "editor", id: null, item: null, initialType: "note" });
          break;
        case "new-ssh-key":
          setView({ mode: "key", id: null, item: null });
          break;
        case "new-ssh-host":
          setView({ mode: "host", id: null, item: null });
          break;
        case "settings":
          setView({ mode: "settings" });
          break;
        case "import-export":
          setView({ mode: "impex" });
          break;
        case "lock-vault":
          void lock();
          break;
        case "filter-all":
        case "filter-login":
        case "filter-note":
        case "filter-ssh":
          setActiveTab("vault");
          setFilter(action.replace("filter-", "") as Filter);
          break;
        case "toggle-terminal":
          setActiveTab((current) => (current === "terminal" ? "vault" : "terminal"));
          break;
        default:
          break;
      }
    });
    return () => {
      unlisten.then((off) => off());
    };
  }, [lock]);

  const afterSave = useCallback(
    async (savedId: string) => {
      await loadItems();
      setRequestedId(savedId);
      setView({ mode: "detail" });
      void api.syncNow?.()?.catch?.(() => {});
    },
    [loadItems],
  );

  async function saveItem(id: string | null, payload: ItemPayload) {
    await afterSave(await api.itemSave(id, payload));
  }

  async function connectToHost(hostId: string) {
    const host = items.find((item) => item.id === hostId);
    if (!host) return;
    setError(null);
    setActiveTab("terminal");
    try {
      await sessions.connect(host);
    } catch (err) {
      setError(toMessage(err));
    }
  }

  function editPayload(payload: ItemPayload) {
    setError(null);
    if (payload.type === "ssh_key") {
      setView({ mode: "key", id: selectedId, item: payload });
    } else if (payload.type === "ssh_host") {
      setView({ mode: "host", id: selectedId, item: payload });
    } else {
      setView({ mode: "editor", id: selectedId, item: payload, initialType: "login" });
    }
  }

  function renderVaultContent() {
    if (view.mode === "settings") {
      return (
        <SettingsPanel
          settings={effectiveSettings}
          onSave={(next) => api.settingsSet(next)}
          onClose={() => setView({ mode: "detail" })}
        />
      );
    }
    if (view.mode === "account") {
      return <AccountPanel onClose={() => setView({ mode: "detail" })} />;
    }
    if (view.mode === "impex") {
      return (
        <ImpexPanel
          onImported={() => {
            void loadItems();
            void api.syncNow?.()?.catch?.(() => {});
          }}
          onClose={() => setView({ mode: "detail" })}
        />
      );
    }
    if (view.mode === "chooser") {
      return (
        <div className="chooser">
          <h2 className="detail-title">New item</h2>
          <p className="muted">What do you want to save?</p>
          <div className="chooser-grid">
            <button
              type="button"
              className="chooser-option"
              onClick={() =>
                setView({ mode: "editor", id: null, item: null, initialType: "login" })
              }
            >
              Login
              <span>Username and password</span>
            </button>
            <button
              type="button"
              className="chooser-option"
              onClick={() =>
                setView({ mode: "editor", id: null, item: null, initialType: "note" })
              }
            >
              Secure note
              <span>Free-form text</span>
            </button>
            <button
              type="button"
              className="chooser-option"
              onClick={() => setView({ mode: "key", id: null, item: null })}
            >
              SSH key
              <span>Generate or import</span>
            </button>
            <button
              type="button"
              className="chooser-option"
              onClick={() => setView({ mode: "host", id: null, item: null })}
            >
              SSH host
              <span>Server to connect to</span>
            </button>
          </div>
        </div>
      );
    }
    if (view.mode === "editor") {
      return (
        <ItemEditor
          id={view.id}
          item={view.item}
          initialType={view.initialType}
          onSave={saveItem}
          onCancel={() => setView({ mode: "detail" })}
        />
      );
    }
    if (view.mode === "key") {
      return (
        <KeyForm
          id={view.id}
          item={view.item}
          onCreated={(id) => void afterSave(id)}
          onSave={saveItem}
          onCancel={() => setView({ mode: "detail" })}
        />
      );
    }
    if (view.mode === "host") {
      return (
        <HostForm
          id={view.id}
          item={view.item}
          items={items}
          onSave={saveItem}
          onCancel={() => setView({ mode: "detail" })}
        />
      );
    }
    if (!selectedId) {
      return (
        <div className="empty">
          <p className="empty-title">Nothing saved yet</p>
          <p className="muted">Add a login, a note, or an SSH host to get started.</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setView({ mode: "chooser" })}
          >
            Add your first item
          </button>
        </div>
      );
    }
    return (
      <ItemDetail
        key={selectedId}
        id={selectedId}
        copyClearSecs={effectiveSettings.clipboard_clear_secs}
        items={items}
        onEdit={editPayload}
        onConnect={(id) => void connectToHost(id)}
        onDeleted={() => {
          setRequestedId(null);
          setView({ mode: "detail" });
          void loadItems();
          void api.syncNow?.()?.catch?.(() => {});
        }}
      />
    );
  }

  return (
    <div className="workbench">
      <Rail
        counts={counts}
        filter={filter}
        onFilter={setFilter}
        onNewItem={() => setView({ mode: "chooser" })}
        onAccount={() => setView({ mode: "account" })}
        onImpex={() => setView({ mode: "impex" })}
        onSettings={() => setView({ mode: "settings" })}
        onLock={lock}
      />
      <ItemList
        items={visibleItems}
        selectedId={selectedId}
        query={query}
        onQuery={setQuery}
        onSelect={(id) => {
          setRequestedId(id);
          setView({ mode: "detail" });
          setActiveTab("vault");
        }}
        filter={filter}
        sshSubFilter={sshSubFilter}
        onSshSubFilter={setSshSubFilter}
        sshCounts={sshCounts}
      />
      <main className="content">
        <div className="tabstrip" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "vault"}
            className="tab"
            onClick={() => setActiveTab("vault")}
          >
            Vault
          </button>
          {sessions.sessions.map((session) => (
            <span
              key={session.id}
              className={`tab-group${
                activeTab === "terminal" && sessions.activeId === session.id ? " is-active" : ""
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "terminal" && sessions.activeId === session.id}
                className="tab-label"
                onClick={() => {
                  sessions.setActiveId(session.id);
                  setActiveTab("terminal");
                }}
              >
                {session.title}
                {session.status === "closed" ? " · closed" : ""}
              </button>
              <button
                type="button"
                className="tab-close"
                aria-label={`Close ${session.title}`}
                onClick={() => {
                  sessions.close(session.id);
                  if (sessions.activeId === session.id) setActiveTab("vault");
                }}
              >
                ×
              </button>
            </span>
          ))}
          {sessions.sessions.some((session) => session.status === "closed") && (
            <button type="button" className="tab-close-all" onClick={sessions.closeClosed}>
              Close closed
            </button>
          )}
        </div>

        {error && <p className="banner">{error}</p>}

        <div className="content-body" hidden={activeTab !== "vault"}>
          {renderVaultContent()}
        </div>

        {sessions.sessions.map((session) => (
          <div
            key={session.id}
            className="terminal-panel"
            hidden={!(activeTab === "terminal" && sessions.activeId === session.id)}
          >
            <TerminalView
              sessionId={session.id}
              onData={sessions.write}
              onResize={sessions.resize}
              onReady={sessions.markOpen}
              registerWriter={sessions.registerWriter}
              unregisterWriter={sessions.unregisterWriter}
            />
            {session.status === "closed" && (
              <p className="terminal-status">
                Session closed{session.reason ? ` · ${session.reason}` : ""}
              </p>
            )}
          </div>
        ))}
      </main>

      {sessions.hostKeyPrompt && (
        <HostKeyDialog
          state={sessions.hostKeyPrompt}
          onRespond={(accept, remember) => void sessions.respondHostKey(accept, remember)}
          onDismiss={sessions.clearHostKeyPrompt}
        />
      )}
    </div>
  );
}
