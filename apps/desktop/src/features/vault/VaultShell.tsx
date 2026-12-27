import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ToastProvider } from "../../components/Toast";
import { UnsavedDialog } from "../../components/UnsavedDialog";
import { api, onMenu, toMessage, type ItemPayload, type ItemType, type Settings } from "../../lib/ipc";
import { SecurityContext, summarize } from "../../lib/security";
import { couldNot, useSay } from "../../lib/toast";
import { EditorContext, useUnsavedGuard } from "../../lib/unsaved";
import { FolderManager } from "../folders/FolderManager";
import { AnyEditor, type EditTarget } from "../items/AnyEditor";
import { ItemDetail } from "../items/ItemDetail";
import { ItemList } from "../items/ItemList";
import { TrashView } from "../items/TrashView";
import { useCopyField } from "../items/useCopyField";
import { useTrash } from "../items/useTrash";
import { SecurityView } from "../security/SecurityView";
import { useSecurityCheck } from "../security/useSecurityCheck";
import { SettingsView, type SettingsSection } from "../settings/SettingsView";
import { HostKeyDialog } from "../ssh/HostKeyDialog";
import { QuickRun } from "../terminal/QuickRun";
import { SessionHeader, SessionStatusBar, TerminalChrome } from "../terminal/SessionChrome";
import { TerminalView } from "../terminal/TerminalView";
import { useHostSummary } from "../terminal/useHostSummary";
import { useSessions } from "../terminal/useSessions";
import { FirstRun } from "./FirstRun";
import { HomeView } from "./HomeView";
import { countByFolder, countItems, filterItems, viewHeading, type Filter, type ItemView } from "./itemFilter";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { useSortOrder } from "./useSortOrder";
import { useVault } from "./useVault";
import "./shell.css";

/** What fills the space right of the sidebar. An open session is shown in front of it. */
type Screen =
  | { kind: "home" }
  | { kind: "vault" }
  | { kind: "security" }
  | { kind: "trash" }
  | { kind: "settings"; section: SettingsSection };

/** An open editor, and where Cancel goes back to. */
type Editor = EditTarget & { key: number; from: Screen };

type Props = {
  settings: Settings | null;
  onLocked: () => void;
  onSettingsChanged?: (settings: Settings) => void;
};

const DEFAULT_SETTINGS: Settings = {
  auto_lock_secs: 300,
  clipboard_clear_secs: 45,
  auto_sync_secs: 60,
  auto_update_check: true,
  background_lock_secs: 60,
};

const EVERYTHING: ItemView = { filter: "all", folderId: null, query: "" };

const MENU_FILTERS: Record<string, Filter> = {
  "filter-all": "all",
  "filter-login": "login",
  "filter-card": "card",
  "filter-note": "note",
  "filter-host": "ssh_host",
  "filter-key": "ssh_key",
};

const MENU_NEW: Record<string, ItemType> = {
  "new-login": "login",
  "new-note": "note",
  "new-card": "card",
  "new-ssh-key": "ssh_key",
  "new-ssh-host": "ssh_host",
};

export function VaultShell(props: Props) {
  return (
    <ToastProvider>
      <Shell {...props} />
    </ToastProvider>
  );
}

function Shell({ settings, onLocked, onSettingsChanged }: Props) {
  const { items, folders, trash, loaded, revision, error: loadError, changed, sync } = useVault();
  const [screen, setScreen] = useState<Screen>({ kind: "home" });
  const [view, setView] = useState<ItemView>(EVERYTHING);
  const [sort, setSort] = useSortOrder();
  const [requestedId, setRequestedId] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [inSession, setInSession] = useState(false);
  const [managingFolders, setManagingFolders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localSettings, setLocalSettings] = useState<Settings | null>(null);
  const effectiveSettings = localSettings ?? settings ?? DEFAULT_SETTINGS;
  const say = useSay();
  const copy = useCopyField(effectiveSettings.clipboard_clear_secs);
  const guard = useUnsavedGuard();
  const { leave } = guard;
  const bin = useTrash({
    onChanged: () => void changed(),
    onTrashed: () => setRequestedId(null),
    onUndone: setRequestedId,
  });
  const security = useSecurityCheck(items, revision, changed);
  const sessions = useSessions();
  const activeSession = sessions.sessions.find((session) => session.id === sessions.activeId);
  const activeHost = useHostSummary(activeSession?.hostId ?? null, activeSession?.status);

  const counts = useMemo(() => countItems(items), [items]);
  const folderCounts = useMemo(() => countByFolder(items), [items]);
  // A folder that was deleted, here or on another device, falls back to All items.
  const folderId = folders.some((folder) => folder.id === view.folderId) ? view.folderId : null;
  const visibleItems = useMemo(() => filterItems(items, { ...view, folderId }, sort), [items, view, folderId, sort]);

  // Show the first item of the list until one is chosen.
  const shownId = (items.some((item) => item.id === requestedId) ? requestedId : visibleItems[0]?.id) ?? null;
  const nothingYet = loaded && !loadError && items.length === 0 && trash.length === 0;
  const showingSession = inSession && activeSession !== undefined;

  /** Goes somewhere else, once nothing unsaved stands in the way. */
  const go = useCallback(
    (next: Screen, then?: () => void) =>
      leave(() => {
        setEditor(null);
        setInSession(false);
        setScreen(next);
        then?.();
      }),
    [leave],
  );

  const showList = useCallback(
    (next: Partial<ItemView>) =>
      go({ kind: "vault" }, () => {
        setView({ ...EVERYTHING, ...next });
        setRequestedId(null);
      }),
    [go],
  );

  const inVault = screen.kind === "vault";
  const openItem = useCallback(
    (id: string) =>
      go({ kind: "vault" }, () => {
        if (!inVault) setView(EVERYTHING);
        setRequestedId(id);
      }),
    [go, inVault],
  );

  function search(query: string) {
    // The list is right there, so an open editor stays open.
    if (inVault) setView({ ...view, query });
    else showList({ query });
    if (!editor) setRequestedId(null);
  }

  const editorCount = useRef(0);
  const openEditor = useCallback(
    (target: EditTarget) =>
      go({ kind: "vault" }, () => {
        editorCount.current += 1;
        setEditor({ ...target, key: editorCount.current, from: screen });
      }),
    [go, screen],
  );
  const startNew = useCallback((type: ItemType) => openEditor({ type, id: null, item: null }), [openEditor]);

  /** Opens the editor of a login from a list, where only its name is known. */
  async function changePassword(id: string) {
    try {
      openEditor({ type: "login", id, item: await api.itemGet(id) });
    } catch (err) {
      say(couldNot("open the login", err));
    }
  }

  const lock = useCallback(
    () =>
      leave(() => {
        void api.vaultLock().finally(onLocked);
      }),
    [leave, onLocked],
  );

  useEffect(() => {
    const unlisten = onMenu((action) => {
      if (action in MENU_FILTERS) return showList({ filter: MENU_FILTERS[action] });
      if (action in MENU_NEW) return startNew(MENU_NEW[action]);
      switch (action) {
        case "home":
        case "security":
        case "trash":
          return go({ kind: action });
        case "settings":
          return go({ kind: "settings", section: "security" });
        case "import-export":
          return go({ kind: "settings", section: "transfer" });
        case "lock-vault":
          return lock();
        case "toggle-terminal":
          return setInSession((current) => !current && sessions.sessions.length > 0);
      }
    });
    return () => {
      unlisten.then((off) => off());
    };
  }, [showList, startNew, go, lock, sessions.sessions.length]);

  async function afterSave(id: string, added: string | null) {
    await changed();
    setRequestedId(id);
    setEditor(null);
    say(added === null ? "Changes saved." : `${added} added.`);
  }

  async function changeFolders(change: Promise<unknown>) {
    await change;
    await changed();
  }

  async function connectToHost(hostId: string) {
    const host = items.find((item) => item.id === hostId);
    if (!host) return;
    setError(null);
    setInSession(true);
    try {
      await sessions.connect(host);
    } catch (err) {
      setError(toMessage(err));
      setInSession(false);
    }
  }

  async function reconnect(sessionId: string) {
    setError(null);
    setInSession(true);
    try {
      await sessions.reconnect(sessionId);
    } catch (err) {
      setError(toMessage(err));
    }
  }

  async function saveSettings(next: Settings) {
    await api.settingsSet(next);
    setLocalSettings(next);
    onSettingsChanged?.(next);
  }

  function renderScreen() {
    if (screen.kind === "settings") {
      return (
        <SettingsView
          section={screen.section}
          onSection={(section) => setScreen({ kind: "settings", section })}
          settings={effectiveSettings}
          onSaveSettings={saveSettings}
          onImported={() => void changed()}
          onAccountChanged={() => void sync.refreshStatus()}
        />
      );
    }
    if (screen.kind === "security") {
      return <SecurityView items={items} onOpen={openItem} onChangePassword={(id) => void changePassword(id)} />;
    }
    if (screen.kind === "trash") {
      return (
        <TrashView entries={trash} onRestore={(entry) => void bin.restore(entry)} onDeleteForever={bin.deleteForever} onEmpty={bin.empty} />
      );
    }
    if (editor) {
      return (
        <AnyEditor
          key={editor.key}
          target={editor}
          items={items}
          folders={folders}
          onSaved={afterSave}
          onCancel={() => go(editor.from)}
        />
      );
    }
    if (!loaded) return null;
    if (nothingYet) {
      return (
        <div className="wide-pane">
          <FirstRun onImport={() => go({ kind: "settings", section: "transfer" })} onNew={startNew} />
        </div>
      );
    }
    if (screen.kind === "home") {
      return (
        <HomeView
          items={items}
          onOpen={openItem}
          onCopy={copy}
          onConnect={(id) => void connectToHost(id)}
          onAllItems={() => showList({})}
          onSecurity={() => go({ kind: "security" })}
        />
      );
    }
    if (!shownId) {
      return <p className="content-hint muted">Choose an item to see it here.</p>;
    }
    return (
      <ItemDetail
        key={shownId}
        id={shownId}
        copyClearSecs={effectiveSettings.clipboard_clear_secs}
        items={items}
        folders={folders}
        onEdit={(item: ItemPayload) => openEditor({ type: item.type, id: shownId, item })}
        onTrash={(item) => void bin.moveToTrash({ id: shownId, name: item.name, item_type: item.type })}
        onConnect={(id) => void connectToHost(id)}
        onSelect={openItem}
        refreshKey={revision}
        onChanged={() => void changed()}
      />
    );
  }

  const promptSession = sessions.hostKeyPrompt
    ? sessions.sessions.find((session) => session.id === sessions.hostKeyPrompt?.prompt.session_id)
    : undefined;
  const showingList = inVault && !showingSession && !nothingYet;
  const banner = error ?? loadError;

  return (
    <EditorContext value={guard.report}>
      <SecurityContext value={security}>
        <div className="app-frame">
          <TopBar
            email={sync.status?.email ?? null}
            search={showingSession ? null : { query: view.query, onQuery: search }}
            onNew={startNew}
          />
          <div className={`workbench${showingList ? "" : " is-wide"}`}>
            <Sidebar
              homeActive={screen.kind === "home" && !showingSession}
              onHome={() => go({ kind: "home" })}
              counts={counts}
              filter={inVault && !showingSession && !folderId ? view.filter : null}
              onFilter={(filter) => showList({ filter })}
              folders={folders}
              folderCounts={folderCounts}
              activeFolderId={inVault && !showingSession ? folderId : null}
              onFolder={(id) => showList({ folderId: id })}
              onCreateFolder={(name) => changeFolders(api.folderSave(null, name))}
              onManageFolders={() => setManagingFolders(true)}
              sessions={sessions.sessions}
              activeSessionId={showingSession ? sessions.activeId : null}
              onOpenSession={(id) => {
                sessions.setActiveId(id);
                setInSession(true);
              }}
              onReconnect={(id) => void reconnect(id)}
              onDismissSession={(id) => {
                if (sessions.activeId === id) setInSession(false);
                sessions.close(id);
              }}
              atRisk={security.check ? summarize(security.check).atRisk : 0}
              securityActive={screen.kind === "security" && !showingSession}
              onSecurity={() => go({ kind: "security" })}
              trashCount={trash.length}
              trashActive={screen.kind === "trash" && !showingSession}
              onTrash={() => go({ kind: "trash" })}
              sync={sync}
              autoLockSecs={effectiveSettings.auto_lock_secs}
              settingsActive={screen.kind === "settings" && !showingSession}
              onSettings={() => go({ kind: "settings", section: "security" })}
              onLock={lock}
            />

            {showingList && (
              <ItemList
                items={visibleItems}
                selectedId={editor ? editor.id : shownId}
                heading={viewHeading({ ...view, folderId }, folders)}
                query={view.query}
                onClearQuery={() => search("")}
                sort={sort}
                onSort={setSort}
                onSelect={openItem}
                onCopy={copy}
                onConnect={(id) => void connectToHost(id)}
              />
            )}

            <main className={`content${showingSession ? " is-session" : ""}`}>
              {banner && (
                <div className="banner" role="alert">
                  <p>{banner}</p>
                  {error && (
                    <Button variant="link" onClick={() => setError(null)}>
                      Dismiss
                    </Button>
                  )}
                </div>
              )}

              {/* Kept while a session is in front, so an open editor is still there afterwards. */}
              <div className="content-body" hidden={showingSession}>
                {renderScreen()}
              </div>

              {showingSession && activeSession && (
                <SessionHeader
                  session={activeSession}
                  host={activeHost}
                  items={items}
                  onBack={() => setInSession(false)}
                  onShowHost={() => openItem(activeSession.hostId)}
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
                  <QuickRun
                    disabled={activeSession.status !== "open"}
                    onSend={(bytes) => sessions.write(activeSession.id, bytes)}
                  />
                )}
                {showingSession && activeSession && (
                  <SessionStatusBar session={activeSession} host={activeHost} items={items} />
                )}
              </section>
            </main>
          </div>

          {managingFolders && (
            <FolderManager
              folders={folders}
              counts={folderCounts}
              onRename={(id, name) => changeFolders(api.folderSave(id, name))}
              onDelete={(id) => changeFolders(api.folderDelete(id))}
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
                  if (accept && remember) void changed();
                });
              }}
              onDismiss={sessions.clearHostKeyPrompt}
              onShowHost={
                promptSession
                  ? () => {
                      sessions.clearHostKeyPrompt();
                      openItem(promptSession.hostId);
                    }
                  : undefined
              }
            />
          )}

          {bin.confirmation && <ConfirmDialog {...bin.confirmation} onClose={bin.closeConfirmation} />}
          <UnsavedDialog {...guard} />
        </div>
      </SecurityContext>
    </EditorContext>
  );
}
