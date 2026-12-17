import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import {
  api,
  onMenu,
  toMessage,
  type CardItem,
  type FolderEntry,
  type ItemIndexEntry,
  type ItemPayload,
  type Settings,
  type SshHostItem,
  type SshKeyItem,
} from "../../lib/ipc";
import { FolderManager } from "../folders/FolderManager";
import { CardForm } from "../items/CardForm";
import { ItemDetail } from "../items/ItemDetail";
import { ItemEditor } from "../items/ItemEditor";
import { ItemList } from "../items/ItemList";
import { SettingsView, type SettingsSection } from "../settings/SettingsView";
import { HostForm } from "../ssh/HostForm";
import { HostKeyDialog } from "../ssh/HostKeyDialog";
import { KeyForm } from "../ssh/KeyForm";
import { useSyncStatus } from "../sync/useSyncStatus";
import { SessionHeader, SessionStatusBar, TerminalChrome } from "../terminal/SessionChrome";
import { TerminalView } from "../terminal/TerminalView";
import { useHostSummary } from "../terminal/useHostSummary";
import { useSessions } from "../terminal/useSessions";
import { Sidebar, type Filter } from "./Sidebar";
import { TopBar } from "./TopBar";
import "./shell.css";

type View =
  | { mode: "detail" }
  | { mode: "chooser" }
  | { mode: "editor"; id: string | null; item: ItemPayload | null; initialType: "login" | "note" }
  | { mode: "card"; id: string | null; item: CardItem | null }
  | { mode: "key"; id: string | null; item: SshKeyItem | null }
  | { mode: "host"; id: string | null; item: SshHostItem | null };

/** What fills the space right of the sidebar. */
type Screen = { kind: "vault" } | { kind: "session" } | { kind: "settings"; section: SettingsSection };

type Props = {
  settings: Settings | null;
  onLocked: () => void;
  onSettingsChanged?: (settings: Settings) => void;
};

const DEFAULT_SETTINGS: Settings = {
  auto_lock_secs: 300,
  clipboard_clear_secs: 45,
  auto_sync_secs: 60,
};

const FILTER_HEADINGS: Record<Filter, string> = {
  all: "All items",
  favorites: "Favorites",
  login: "Logins",
  card: "Credit cards",
  note: "Secure notes",
  ssh_host: "SSH hosts",
  ssh_key: "SSH keys",
};

const MENU_FILTERS: Record<string, Filter> = {
  "filter-all": "all",
  "filter-login": "login",
  "filter-card": "card",
  "filter-note": "note",
  "filter-host": "ssh_host",
  "filter-key": "ssh_key",
};

export function VaultShell({ settings, onLocked, onSettingsChanged }: Props) {
  const [items, setItems] = useState<ItemIndexEntry[]>([]);
  const [requestedId, setRequestedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [folders, setFolders] = useState<FolderEntry[]>([]);
  /** A folder shown in place of a section, or null. */
  const [folderId, setFolderId] = useState<string | null>(null);
  const [managingFolders, setManagingFolders] = useState(false);
  const [view, setView] = useState<View>({ mode: "detail" });
  const [screen, setScreen] = useState<Screen>({ kind: "vault" });
  const [error, setError] = useState<string | null>(null);
  const [localSettings, setLocalSettings] = useState<Settings | null>(null);
  const effectiveSettings = localSettings ?? settings ?? DEFAULT_SETTINGS;
  const sessions = useSessions();
  const activeSession = sessions.sessions.find((session) => session.id === sessions.activeId);
  const activeHost = useHostSummary(activeSession?.hostId ?? null, activeSession?.status);

  const loadItems = useCallback(async () => {
    try {
      const [loadedItems, loadedFolders] = await Promise.all([api.itemList(), api.folderList()]);
      setItems(loadedItems);
      setFolders(loadedFolders);
    } catch (err) {
      setError(toMessage(err));
    }
  }, []);

  const sync = useSyncStatus(loadItems);
  const syncConfigured = sync.status?.configured ?? false;
  const syncNowRef = useRef(sync.syncNow);
  useEffect(() => {
    syncNowRef.current = sync.syncNow;
  }, [sync.syncNow]);

  /** Push local changes when an account is connected; a no-op otherwise. */
  const requestSync = useCallback(() => {
    if (syncConfigured) void syncNowRef.current();
  }, [syncConfigured]);

  useEffect(() => {
    let active = true;
    Promise.all([api.itemList(), api.folderList()])
      .then(([loadedItems, loadedFolders]) => {
        if (!active) return;
        setItems(loadedItems);
        setFolders(loadedFolders);
      })
      .catch((err) => {
        if (active) setError(toMessage(err));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!syncConfigured) return;
    void syncNowRef.current();
    const handleFocus = () => void syncNowRef.current();
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [syncConfigured]);

  const selectedId = useMemo(() => {
    if (requestedId && items.some((item) => item.id === requestedId)) {
      return requestedId;
    }
    return null;
  }, [items, requestedId]);

  const counts = useMemo(() => {
    const byType = (type: string) => items.filter((item) => item.item_type === type).length;
    return {
      all: items.length,
      favorites: items.filter((item) => item.favorite).length,
      login: byType("login"),
      card: byType("card"),
      note: byType("note"),
      ssh_host: byType("ssh_host"),
      ssh_key: byType("ssh_key"),
    };
  }, [items]);

  const folderCounts = useMemo(() => {
    const byFolder: Record<string, number> = {};
    for (const item of items) {
      if (item.folder_id) byFolder[item.folder_id] = (byFolder[item.folder_id] ?? 0) + 1;
    }
    return byFolder;
  }, [items]);

  // A folder that was deleted, here or on another device, falls back to All items.
  const activeFolder = folders.find((folder) => folder.id === folderId) ?? null;

  const visibleItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items
      .filter((item) => {
        if (activeFolder) return item.folder_id === activeFolder.id;
        if (filter === "all") return true;
        return filter === "favorites" ? item.favorite === true : item.item_type === filter;
      })
      .filter((item) => {
        if (!needle) return true;
        return (
          item.name.toLowerCase().includes(needle) ||
          (item.username?.toLowerCase().includes(needle) ?? false) ||
          (item.subtitle?.toLowerCase().includes(needle) ?? false)
        );
      })
      // Most recently updated first, then by name.
      .sort(
        (a, b) =>
          b.updated_at.localeCompare(a.updated_at) ||
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
      );
  }, [items, filter, activeFolder, query]);

  // Show the first visible item when nothing is selected yet.
  const shownId = selectedId ?? visibleItems[0]?.id ?? null;

  const lock = useCallback(async () => {
    try {
      await api.vaultLock();
    } finally {
      onLocked();
    }
  }, [onLocked]);

  const showVault = useCallback((next?: View) => {
    setScreen({ kind: "vault" });
    if (next) setView(next);
  }, []);

  useEffect(() => {
    const unlisten = onMenu((action) => {
      if (action in MENU_FILTERS) {
        setFilter(MENU_FILTERS[action]);
        setFolderId(null);
        showVault({ mode: "detail" });
        return;
      }
      switch (action) {
        case "new-login":
          showVault({ mode: "editor", id: null, item: null, initialType: "login" });
          break;
        case "new-note":
          showVault({ mode: "editor", id: null, item: null, initialType: "note" });
          break;
        case "new-card":
          showVault({ mode: "card", id: null, item: null });
          break;
        case "new-ssh-key":
          showVault({ mode: "key", id: null, item: null });
          break;
        case "new-ssh-host":
          showVault({ mode: "host", id: null, item: null });
          break;
        case "settings":
          setScreen({ kind: "settings", section: "security" });
          break;
        case "import-export":
          setScreen({ kind: "settings", section: "transfer" });
          break;
        case "lock-vault":
          void lock();
          break;
        case "toggle-terminal":
          setScreen((current) =>
            current.kind === "session" || sessions.sessions.length === 0
              ? { kind: "vault" }
              : { kind: "session" },
          );
          break;
        default:
          break;
      }
    });
    return () => {
      unlisten.then((off) => off());
    };
  }, [lock, showVault, sessions.sessions.length]);

  const afterSave = useCallback(
    async (savedId: string) => {
      await loadItems();
      setRequestedId(savedId);
      setView({ mode: "detail" });
      requestSync();
    },
    [loadItems, requestSync],
  );

  async function saveItem(id: string | null, payload: ItemPayload) {
    await afterSave(await api.itemSave(id, payload));
  }

  async function createFolder(name: string) {
    await api.folderSave(null, name);
    await loadItems();
    requestSync();
  }

  async function renameFolder(id: string, name: string) {
    await api.folderSave(id, name);
    await loadItems();
    requestSync();
  }

  async function deleteFolder(id: string) {
    await api.folderDelete(id);
    if (folderId === id) setFolderId(null);
    await loadItems();
    requestSync();
  }

  async function connectToHost(hostId: string) {
    const host = items.find((item) => item.id === hostId);
    if (!host) return;
    setError(null);
    setScreen({ kind: "session" });
    try {
      await sessions.connect(host);
    } catch (err) {
      setError(toMessage(err));
      setScreen({ kind: "vault" });
    }
  }

  async function reconnect(sessionId: string) {
    setError(null);
    setScreen({ kind: "session" });
    try {
      await sessions.reconnect(sessionId);
    } catch (err) {
      setError(toMessage(err));
    }
  }

  function dismissSession(sessionId: string) {
    const wasActive = sessions.activeId === sessionId;
    sessions.close(sessionId);
    if (wasActive && screen.kind === "session") setScreen({ kind: "vault" });
  }

  function editPayload(payload: ItemPayload) {
    setError(null);
    if (payload.type === "card") {
      setView({ mode: "card", id: shownId, item: payload });
    } else if (payload.type === "ssh_key") {
      setView({ mode: "key", id: shownId, item: payload });
    } else if (payload.type === "ssh_host") {
      setView({ mode: "host", id: shownId, item: payload });
    } else {
      setView({ mode: "editor", id: shownId, item: payload, initialType: "login" });
    }
  }

  function selectItem(id: string) {
    setRequestedId(id);
    showVault({ mode: "detail" });
  }

  async function saveSettings(next: Settings) {
    await api.settingsSet(next);
    setLocalSettings(next);
    onSettingsChanged?.(next);
  }

  function renderVaultContent() {
    if (view.mode === "chooser") {
      return (
        <div className="pane">
          <section className="card picker" aria-labelledby="picker-title">
            <div className="picker-head">
              <h1 className="page-title" id="picker-title">
                Create a vault item
              </h1>
              <p className="muted">Choose what you want to store encrypted in MyVault.</p>
            </div>
            <div className="picker-options">
              <button
                type="button"
                className="picker-option is-login"
                onClick={() => setView({ mode: "editor", id: null, item: null, initialType: "login" })}
              >
                <Icon name="login" size={20} />
                <span className="picker-label">Create a login</span>
                <Icon name="forward" />
              </button>
              <button
                type="button"
                className="picker-option is-card"
                onClick={() => setView({ mode: "card", id: null, item: null })}
              >
                <Icon name="card" size={20} />
                <span className="picker-label">Add a credit card</span>
                <Icon name="forward" />
              </button>
              <button
                type="button"
                className="picker-option is-key"
                onClick={() => setView({ mode: "key", id: null, item: null })}
              >
                <Icon name="key" size={20} />
                <span className="picker-label">Store an SSH key</span>
                <Icon name="forward" />
              </button>
              <button
                type="button"
                className="picker-option is-host"
                onClick={() => setView({ mode: "host", id: null, item: null })}
              >
                <Icon name="terminal" size={20} />
                <span className="picker-label">Store an SSH host</span>
                <Icon name="forward" />
              </button>
              <button
                type="button"
                className="picker-option is-note"
                onClick={() => setView({ mode: "editor", id: null, item: null, initialType: "note" })}
              >
                <Icon name="note" size={20} />
                <span className="picker-label">Create a secure note</span>
                <Icon name="forward" />
              </button>
            </div>
          </section>
        </div>
      );
    }
    if (view.mode === "editor") {
      return (
        <ItemEditor
          id={view.id}
          item={view.item}
          initialType={view.initialType}
          folders={folders}
          onSave={saveItem}
          onCancel={() => setView({ mode: "detail" })}
        />
      );
    }
    if (view.mode === "card") {
      return (
        <CardForm
          id={view.id}
          item={view.item}
          folders={folders}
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
          folders={folders}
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
          folders={folders}
          onSave={saveItem}
          onCancel={() => setView({ mode: "detail" })}
        />
      );
    }
    if (items.length === 0) {
      return (
        <div className="empty">
          <h1 className="empty-title">Nothing saved yet</h1>
          <p className="muted">Add a login, a credit card, a secure note, an SSH host or an SSH key to get started.</p>
          <Button variant="primary" onClick={() => setView({ mode: "chooser" })}>
            Add your first item
          </Button>
        </div>
      );
    }
    if (!shownId) {
      return (
        <div className="empty">
          <p className="muted">Choose an item from the list to see it here.</p>
        </div>
      );
    }
    return (
      <ItemDetail
        key={shownId}
        id={shownId}
        copyClearSecs={effectiveSettings.clipboard_clear_secs}
        items={items}
        folders={folders}
        onEdit={editPayload}
        onConnect={(id) => void connectToHost(id)}
        onSelect={selectItem}
        refreshKey={sync.lastSyncedAt?.getTime() ?? 0}
        onChanged={() => {
          void loadItems();
          requestSync();
        }}
        onDeleted={() => {
          setRequestedId(null);
          setView({ mode: "detail" });
          void loadItems();
          requestSync();
        }}
      />
    );
  }

  const showingSession = screen.kind === "session" && activeSession !== undefined;
  const promptSession = sessions.hostKeyPrompt
    ? sessions.sessions.find((session) => session.id === sessions.hostKeyPrompt?.prompt.session_id)
    : undefined;
  const showingSettings = screen.kind === "settings";

  return (
    <div className="app-frame">
      <TopBar
        email={sync.status?.email ?? null}
        search={showingSession || showingSettings ? null : { query, onQuery: setQuery }}
        onNewItem={() => showVault({ mode: "chooser" })}
      />
      <div
        className={`workbench${showingSession || showingSettings ? " is-wide" : ""}`}
        data-screen={showingSession ? "session" : screen.kind === "settings" ? "settings" : "vault"}
      >
        <Sidebar
          counts={counts}
          filter={screen.kind === "vault" && !activeFolder ? filter : null}
          onFilter={(next) => {
            setFilter(next);
            setFolderId(null);
            showVault({ mode: "detail" });
          }}
          folders={folders}
          folderCounts={folderCounts}
          activeFolderId={screen.kind === "vault" ? (activeFolder?.id ?? null) : null}
          onFolder={(id) => {
            setFolderId(id);
            showVault({ mode: "detail" });
          }}
          onCreateFolder={createFolder}
          onManageFolders={() => setManagingFolders(true)}
          sessions={sessions.sessions}
          activeSessionId={showingSession ? sessions.activeId : null}
          onOpenSession={(id) => {
            sessions.setActiveId(id);
            setScreen({ kind: "session" });
          }}
          onReconnect={(id) => void reconnect(id)}
          onDismissSession={dismissSession}
          sync={sync}
          autoLockSecs={effectiveSettings.auto_lock_secs}
          settingsActive={showingSettings}
          onSettings={() => setScreen({ kind: "settings", section: "security" })}
          onLock={() => void lock()}
        />

        {!showingSession && !showingSettings && (
          <ItemList
            items={visibleItems}
            selectedId={shownId}
            heading={activeFolder ? activeFolder.name : FILTER_HEADINGS[filter]}
            query={query}
            onClearQuery={() => setQuery("")}
            onSelect={selectItem}
            totalCount={activeFolder ? (folderCounts[activeFolder.id] ?? 0) : filter === "all" ? items.length : counts[filter]}
          />
        )}

        <main className={`content${showingSession ? " is-session" : ""}`}>
          {error && (
            <div className="banner" role="alert">
              <p>{error}</p>
              <Button variant="link" onClick={() => setError(null)}>
                Dismiss
              </Button>
            </div>
          )}

          {showingSettings && (
            <SettingsView
              section={screen.section}
              onSection={(section) => setScreen({ kind: "settings", section })}
              settings={effectiveSettings}
              onSaveSettings={saveSettings}
              onImported={() => {
                void loadItems();
                requestSync();
              }}
              onAccountChanged={() => void sync.refreshStatus()}
              onClose={() => setScreen({ kind: "vault" })}
            />
          )}

          <div className="content-body" hidden={showingSession || showingSettings}>
            {renderVaultContent()}
          </div>

          {showingSession && activeSession && (
            <SessionHeader
              session={activeSession}
              host={activeHost}
              items={items}
              onBack={() => setScreen({ kind: "vault" })}
              onShowHost={() => selectItem(activeSession.hostId)}
              onDisconnect={() => sessions.disconnect(activeSession.id)}
              onReconnect={() => void reconnect(activeSession.id)}
            />
          )}

          <section className="terminal-window" aria-label="SSH terminal" hidden={!showingSession}>
            {showingSession && activeSession && <TerminalChrome session={activeSession} host={activeHost} />}
            <div className="terminal-stack">
              {sessions.sessions.map((session) => (
                <div key={session.id} className="terminal-panel" hidden={sessions.activeId !== session.id}>
                  <TerminalView
                    sessionId={session.id}
                    onData={sessions.write}
                    onResize={sessions.resize}
                    registerWriter={sessions.registerWriter}
                    unregisterWriter={sessions.unregisterWriter}
                  />
                </div>
              ))}
            </div>
            {showingSession && activeSession && (
              <SessionStatusBar session={activeSession} host={activeHost} items={items} />
            )}
          </section>
        </main>

        {managingFolders && (
          <FolderManager
            folders={folders}
            counts={folderCounts}
            onRename={renameFolder}
            onDelete={deleteFolder}
            onClose={() => setManagingFolders(false)}
          />
        )}

        {sessions.hostKeyPrompt && (
          <HostKeyDialog
            key={sessions.hostKeyPrompt.prompt.session_id}
            state={sessions.hostKeyPrompt}
            hostId={promptSession?.hostId}
            hostName={promptSession?.title}
            onRespond={(accept, remember) => {
              void sessions.respondHostKey(accept, remember).then(() => {
                if (accept && remember) {
                  void loadItems();
                  requestSync();
                }
              });
            }}
            onDismiss={sessions.clearHostKeyPrompt}
            onShowHost={
              promptSession
                ? () => {
                    sessions.clearHostKeyPrompt();
                    selectItem(promptSession.hostId);
                  }
                : undefined
            }
          />
        )}
      </div>
    </div>
  );
}
