import { useState } from "react";

import { IconButton } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { ToastProvider } from "../components/Toast";
import { UnsavedDialog } from "../components/UnsavedDialog";
import { AnyEditor, type EditTarget } from "../features/items/AnyEditor";
import { ItemDetail } from "../features/items/ItemDetail";
import { TrashView } from "../features/items/TrashView";
import { useCopyField } from "../features/items/useCopyField";
import { useTrash } from "../features/items/useTrash";
import { SecurityView } from "../features/security/SecurityView";
import { useSecurityCheck } from "../features/security/useSecurityCheck";
import { HostKeyDialog } from "../features/ssh/HostKeyDialog";
import { useSessions } from "../features/terminal/useSessions";
import { FirstRun } from "../features/vault/FirstRun";
import type { ItemView } from "../features/vault/itemFilter";
import { NewItemMenu } from "../features/vault/NewItemMenu";
import { useSortOrder } from "../features/vault/useSortOrder";
import { useVault } from "../features/vault/useVault";
import { api, type Settings } from "../lib/ipc";
import { SecurityContext } from "../lib/security";
import { couldNot, useSay } from "../lib/toast";
import { EditorContext, useUnsavedGuard } from "../lib/unsaved";
import { GeneratorScreen } from "./GeneratorScreen";
import { HomeScreen } from "./HomeScreen";
import {
  EDITOR_ROUTE,
  SECURITY_ROUTE,
  TRASH_ROUTE,
  canGoBack,
  itemIdOf,
  itemRoute,
  sessionIdOf,
  sessionRoute,
  settingsRoute,
  settingsSectionOf,
  useMobileNav,
} from "./navigation";
import type { RowHandlers } from "./RowList";
import { SessionScreen } from "./SessionScreen";
import { SettingsScreen } from "./SettingsScreen";
import { SshScreen } from "./SshScreen";
import { TabBar } from "./TabBar";
import { useBackButton } from "./useBackButton";
import { VaultListScreen } from "./VaultListScreen";
import "./mobile.css";

const DEFAULT_CLEAR_SECS = 45;

type Props = {
  settings?: Settings | null;
  /** Called with the new values after a setting is saved, so the rest of the app sees them. */
  onSettingsChanged?: (settings: Settings) => void;
  onLocked: () => void;
};

/** The phone layout once the vault is open. */
export function MobileShell(props: Props) {
  return (
    <div className="m-app">
      <ToastProvider>
        <Shell {...props} />
      </ToastProvider>
    </div>
  );
}

/**
 * An app bar, one screen at a time, and the bottom tabs. An item and an editor bring their own
 * bar, so their name is on the screen once.
 */
function Shell({ settings = null, onSettingsChanged, onLocked }: Props) {
  const { state, selectTab, push, back, close, show } = useMobileNav();
  const { items, folders, trash, loaded, error, revision, changed, sync } = useVault();
  const [chosenView, setView] = useState<ItemView>({ filter: "all", folderId: null, query: "" });
  const [sort, setSort] = useSortOrder();
  const [target, setTarget] = useState<EditTarget | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  // Sessions live here, above the tabs, so changing tab does not drop a connection.
  const ssh = useSessions();
  const say = useSay();
  const guard = useUnsavedGuard();
  const clearSecs = settings?.clipboard_clear_secs ?? DEFAULT_CLEAR_SECS;
  const copy = useCopyField(clearSecs);
  const bin = useTrash({
    onChanged: () => void changed(),
    onTrashed: (id) => close(itemRoute(id, "")),
    onUndone: () => {},
  });

  const security = useSecurityCheck(items, revision, changed);

  const top = state.stack[state.stack.length - 1];
  const atRoot = state.stack.length === 1;
  const itemId = itemIdOf(top);
  const sessionId = sessionIdOf(top);
  const editing = top.id === EDITOR_ROUTE.id && target !== null;
  const nothingYet = loaded && !error && items.length === 0 && trash.length === 0;
  // A folder that was deleted, here or on another device, falls back to All items.
  const inFolder = folders.some((folder) => folder.id === chosenView.folderId);
  const view = inFolder ? chosenView : { ...chosenView, folderId: null };

  function openEditor(next: EditTarget) {
    setTarget(next);
    push(EDITOR_ROUTE);
  }

  function closeEditor() {
    setTarget(null);
    close(EDITOR_ROUTE);
  }

  const goBack = () => (editing ? guard.leave(closeEditor) : back());

  useBackButton(() => {
    if (!canGoBack(state)) return false;
    goBack();
    return true;
  });

  async function saved(id: string, added: string | null) {
    await changed();
    if (added === null) closeEditor();
    else show([itemRoute(id, added)]);
    setTarget(null);
    say(added === null ? "Changes saved." : `${added} added.`);
  }

  function openItem(id: string) {
    push(itemRoute(id, items.find((item) => item.id === id)?.name ?? "Item"));
  }

  /** Opens the editor of a login from a list, where only its name is known. */
  async function changePassword(id: string) {
    try {
      openEditor({ type: "login", id, item: await api.itemGet(id) });
    } catch (err) {
      say(couldNot("open the login", err));
    }
  }

  async function connect(id: string) {
    const host = items.find((item) => item.id === id);
    if (!host) return;
    setStarting(id);
    try {
      show([sessionRoute(await ssh.connect(host), host.name)], "ssh");
    } catch (err) {
      say(couldNot(`connect to ${host.name}`, err));
    } finally {
      setStarting(null);
    }
  }

  async function reconnect(id: string, title: string) {
    try {
      const next = await ssh.reconnect(id);
      if (next) show([sessionRoute(next, title)], "ssh");
    } catch (err) {
      say(couldNot(`connect to ${title}`, err));
      back();
    }
  }

  async function saveSettings(next: Settings) {
    await api.settingsSet(next);
    onSettingsChanged?.(next);
  }

  async function lock() {
    await api.vaultLock();
    onLocked();
  }

  const rows: RowHandlers = { onOpen: openItem, onCopy: copy, onConnect: (id) => void connect(id) };
  const promptSession = ssh.sessions.find((session) => session.id === ssh.hostKeyPrompt?.prompt.session_id);

  function renderTab() {
    switch (state.tab) {
      case "generator":
        return <GeneratorScreen clearSecs={clearSecs} />;
      case "ssh":
        return (
          <SshScreen
            hosts={items.filter((item) => item.item_type === "ssh_host")}
            sessions={ssh.sessions}
            hidden={!atRoot}
            starting={starting}
            onConnect={(host) => void connect(host.id)}
            onOpenSession={(session) => push(sessionRoute(session.id, session.title))}
          />
        );
      case "settings":
        return (
          <SettingsScreen
            section={settingsSectionOf(top)}
            settings={settings}
            onOpen={(section) => push(settingsRoute(section))}
            onSaveSettings={saveSettings}
            onImported={() => void changed()}
            onAccountChanged={() => void sync.refreshStatus()}
          />
        );
    }
    if (!loaded) return null;
    if (nothingYet) {
      return (
        <div className="m-pane" hidden={!atRoot}>
          <FirstRun
            onImport={() => show([settingsRoute("transfer")], "settings")}
            onNew={(type) => openEditor({ type, id: null, item: null })}
          />
        </div>
      );
    }
    return state.tab === "home" ? (
      <HomeScreen
        items={items}
        onSecurity={() => push(SECURITY_ROUTE)}
        trashCount={trash.length}
        onTrash={() => push(TRASH_ROUTE)}
        hidden={!atRoot}
        {...rows}
      />
    ) : (
      <VaultListScreen
        items={items}
        folders={folders}
        view={view}
        onView={setView}
        sort={sort}
        onSort={setSort}
        hidden={!atRoot}
        {...rows}
      />
    );
  }

  return (
    <EditorContext value={guard.report}>
      <SecurityContext value={security}>
        <div className="m-shell">
          {!itemId && !editing && (
            <header className="m-appbar">
              {!atRoot && <IconButton icon="back" label="Back" iconSize={24} onClick={goBack} />}
              <h1 className="m-appbar-title">{top.title}</h1>
              {atRoot && (
                <>
                  <IconButton icon="lock" label="Lock vault" iconSize={22} onClick={() => void lock()} />
                  <NewItemMenu
                    className="icon-btn"
                    label="New item"
                    onNew={(type) => openEditor({ type, id: null, item: null })}
                  >
                    <Icon name="plus" size={24} />
                  </NewItemMenu>
                </>
              )}
            </header>
          )}

          <main className="m-screen" aria-label={top.title}>
            {error && (
              <p className="m-note" role="alert">
                {error}
              </p>
            )}
            {renderTab()}
            {itemId && (
              <div className="m-pane m-embed has-bar">
                <ItemDetail
                  key={itemId}
                  id={itemId}
                  items={items}
                  folders={folders}
                  copyClearSecs={clearSecs}
                  refreshKey={revision}
                  onEdit={(item) => openEditor({ type: item.type, id: itemId, item })}
                  onTrash={(item) => void bin.moveToTrash({ id: itemId, name: item.name, item_type: item.type })}
                  onConnect={(id) => void connect(id)}
                  onSelect={openItem}
                  onChanged={() => void changed()}
                  onBack={back}
                />
              </div>
            )}
            {editing && (
              <div className="m-pane m-embed has-bar">
                <AnyEditor target={target} items={items} folders={folders} onSaved={saved} onCancel={goBack} />
              </div>
            )}
            {top.id === SECURITY_ROUTE.id && (
              <div className="m-pane m-embed">
                <SecurityView
                  items={items}
                  showTitle={false}
                  onOpen={openItem}
                  onChangePassword={(id) => void changePassword(id)}
                />
              </div>
            )}
            {top.id === TRASH_ROUTE.id && (
              <div className="m-pane m-embed">
                <TrashView
                  entries={trash}
                  showTitle={false}
                  onRestore={(entry) => void bin.restore(entry)}
                  onDeleteForever={bin.deleteForever}
                  onEmpty={bin.empty}
                />
              </div>
            )}
            {/* Mounted whatever the tab, so a terminal keeps its scrollback while you are elsewhere. */}
            {ssh.sessions.map((session) => (
              <SessionScreen
                key={session.id}
                session={session}
                visible={state.tab === "ssh" && sessionId === session.id}
                onData={ssh.write}
                onResize={ssh.resize}
                registerWriter={ssh.registerWriter}
                unregisterWriter={ssh.unregisterWriter}
                onDisconnect={() => ssh.disconnect(session.id)}
                onReconnect={() => void reconnect(session.id, session.title)}
                onClose={() => {
                  ssh.close(session.id);
                  back();
                }}
              />
            ))}
          </main>

          {/* A terminal and an editor want the whole screen; their bar leads back. */}
          {!sessionId && !editing && <TabBar active={state.tab} onSelect={selectTab} />}

          {ssh.hostKeyPrompt && (
            <HostKeyDialog
              state={ssh.hostKeyPrompt}
              hostId={promptSession?.hostId}
              hostName={promptSession?.title}
              onRespond={(accept, remember) => {
                void ssh.respondHostKey(accept, remember).then(() => {
                  if (accept && remember) void changed();
                });
              }}
              onDismiss={ssh.clearHostKeyPrompt}
            />
          )}
          {bin.confirmation && <ConfirmDialog {...bin.confirmation} onClose={bin.closeConfirmation} />}
          <UnsavedDialog {...guard} />
        </div>
      </SecurityContext>
    </EditorContext>
  );
}
