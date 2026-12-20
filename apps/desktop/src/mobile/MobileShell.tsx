import { useCallback, useState } from "react";

import { Icon } from "../components/Icon";
import type { ItemView } from "../features/vault/itemFilter";
import { api, type ItemPayload, type ItemType, type Settings } from "../lib/ipc";
import { CategoryDrawer } from "./CategoryDrawer";
import { EditorScreen, type EditTarget } from "./EditorScreen";
import { GeneratorScreen } from "./GeneratorScreen";
import { HostKeyDialog } from "../features/ssh/HostKeyDialog";
import { useSessions } from "../features/terminal/useSessions";
import { ItemScreen } from "./ItemScreen";
import {
  EDITOR_ROUTE_ID,
  PICKER_ROUTE_ID,
  canGoBack,
  editorRoute,
  itemIdOf,
  itemRoute,
  pickerRoute,
  settingsRoute,
  sessionIdOf,
  sessionRoute,
  settingsSectionOf,
  useMobileNav,
} from "./navigation";
import { NewItemScreen } from "./NewItemScreen";
import { SessionScreen } from "./SessionScreen";
import { SettingsScreen } from "./SettingsScreen";
import { SshScreen } from "./SshScreen";
import { TabBar } from "./TabBar";
import { useBackButton } from "./useBackButton";
import { useVaultItems } from "./useVaultItems";
import { VaultListScreen } from "./VaultListScreen";
import "./mobile.css";

const DEFAULT_CLEAR_SECS = 45;

const NEW_TITLES: Record<ItemType, string> = {
  login: "New login",
  card: "New credit card",
  note: "New secure note",
  ssh_key: "New SSH key",
  ssh_host: "New SSH host",
};

type Props = {
  settings?: Settings | null;
  /** Called with the new values after a setting is saved, so the rest of the app sees them. */
  onSettingsChanged?: (settings: Settings) => void;
  onLocked: () => void;
};

/**
 * The phone layout once the vault is open: an app bar, one screen at a time, and the
 * bottom tabs. The vault tab lists and opens items; the editors arrive in 7.5, and the
 * generator and settings screens in 7.6, so those two show what is coming.
 */
export function MobileShell({ settings = null, onSettingsChanged, onLocked }: Props) {
  const { state, selectTab, push, back, show } = useMobileNav();
  const data = useVaultItems();
  const [view, setView] = useState<ItemView>({ filter: "all", folderId: null, query: "" });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [target, setTarget] = useState<EditTarget | null>(null);
  // Sessions live here, above the tabs, so changing tab does not drop a connection.
  const ssh = useSessions();
  const [starting, setStarting] = useState<string | null>(null);
  const [sshError, setSshError] = useState<string | null>(null);

  const current = state.stack[state.stack.length - 1];
  const itemId = itemIdOf(current);
  const onPicker = current.id === PICKER_ROUTE_ID;
  const editing = current.id === EDITOR_ROUTE_ID && target !== null;
  // An item's name can change after the route was pushed, so the bar reads the live one.
  const title = (itemId && data.items.find((entry) => entry.id === itemId)?.name) || current.title;
  const openSessionId = sessionIdOf(current);
  const showBack = state.stack.length > 1;
  const onVaultRoot = state.tab === "vault" && !showBack;

  const handleBack = useCallback(() => {
    if (drawerOpen) {
      setDrawerOpen(false);
      return true;
    }
    if (!canGoBack(state)) return false;
    back();
    return true;
  }, [drawerOpen, state, back]);
  useBackButton(handleBack);

  const startNew = (kind: ItemType) => {
    setTarget({ kind, id: null, item: null });
    push(editorRoute(NEW_TITLES[kind]));
  };

  const startEdit = (id: string, payload: ItemPayload) => {
    setTarget({ kind: payload.type, id, item: payload });
    push(editorRoute(`Edit ${payload.name}`));
  };

  const saved = async (savedId: string, wasNew: boolean) => {
    await data.reload();
    if (data.sync.status?.configured) void data.sync.syncNow();
    setTarget(null);
    // A new item leaves the picker behind and opens; an edit just returns to its item.
    if (wasNew) show([itemRoute(savedId, "")]);
    else back();
  };

  const hosts = data.items.filter((entry) => entry.item_type === "ssh_host");

  const connect = async (host: { id: string; name: string }) => {
    setSshError(null);
    setStarting(host.id);
    try {
      const id = await ssh.connect(host);
      push(sessionRoute(id, host.name));
    } catch (err) {
      setSshError(err instanceof Error ? err.message : "Could not start the connection.");
    } finally {
      setStarting(null);
    }
  };

  const reconnect = async (id: string, title: string) => {
    try {
      const next = await ssh.reconnect(id);
      if (next) show([sessionRoute(next, title)]);
    } catch (err) {
      setSshError(err instanceof Error ? err.message : "Could not start the connection.");
      back();
    }
  };

  const closeSession = (id: string) => {
    ssh.close(id);
    back();
  };

  const saveSettings = async (next: Settings) => {
    await api.settingsSet(next);
    onSettingsChanged?.(next);
  };

  const lock = async () => {
    await api.vaultLock();
    onLocked();
  };

  return (
    <div className="m-shell">
      <header className="m-appbar">
        {showBack && (
          <button type="button" className="m-icon-btn" aria-label="Back" onClick={back}>
            <Icon name="back" size={24} />
          </button>
        )}
        {onVaultRoot && (
          <button type="button" className="m-icon-btn" aria-label="Open menu" onClick={() => setDrawerOpen(true)}>
            <Icon name="menu" size={24} />
          </button>
        )}
        <h1 className="m-appbar-title">{title}</h1>
        {onVaultRoot && (
          <button
            type="button"
            className="m-icon-btn m-appbar-action"
            aria-label="New item"
            onClick={() => push(pickerRoute())}
          >
            <Icon name="plus" size={24} />
          </button>
        )}
      </header>

      <main className="m-screen" aria-label={title}>
        {state.tab === "vault" && (
          <>
            <VaultListScreen
              items={data.items}
              folders={data.folders}
              view={view}
              onQuery={(query) => setView((previous) => ({ ...previous, query }))}
              onOpen={(id, name) => push(itemRoute(id, name))}
              hidden={showBack}
              loaded={data.loaded}
              error={data.error}
            />
            {onPicker && <NewItemScreen onChoose={startNew} />}
            {editing && target && (
              <EditorScreen
                target={target}
                items={data.items}
                folders={data.folders}
                onSave={async (id, payload) => saved(await api.itemSave(id, payload), id === null)}
                onCreated={(id) => void saved(id, true)}
                onCancel={back}
              />
            )}
            {itemId && (
              <ItemScreen
                id={itemId}
                items={data.items}
                folders={data.folders}
                copyClearSecs={settings?.clipboard_clear_secs ?? DEFAULT_CLEAR_SECS}
                revision={data.revision}
                onEdit={(payload) => startEdit(itemId, payload)}
                onChanged={() => void data.reload()}
                onDeleted={() => {
                  back();
                  void data.reload();
                }}
              />
            )}
          </>
        )}
        {state.tab === "ssh" && (
          <>
            <SshScreen
              hosts={hosts}
              sessions={ssh.sessions}
              hidden={openSessionId !== null}
              starting={starting}
              error={sshError}
              onConnect={(host) => void connect(host)}
              onOpenSession={(session) => push(sessionRoute(session.id, session.title))}
            />
          </>
        )}
        {state.tab === "settings" && (
          <SettingsScreen
            section={settingsSectionOf(current)}
            settings={settings}
            onOpen={(section) => push(settingsRoute(section))}
            onSaveSettings={saveSettings}
            onImported={() => void data.reload()}
            onAccountChanged={() => void data.sync.refreshStatus()}
            onLock={() => void lock()}
          />
        )}
        {state.tab === "generator" && <GeneratorScreen clearSecs={settings?.clipboard_clear_secs ?? DEFAULT_CLEAR_SECS} />}
        {/* Mounted whatever the tab, so a terminal keeps its scrollback while you are elsewhere. */}
        {ssh.sessions.map((session) => (
          <SessionScreen
            key={session.id}
            session={session}
            visible={state.tab === "ssh" && openSessionId === session.id}
            onData={ssh.write}
            onResize={ssh.resize}
            registerWriter={ssh.registerWriter}
            unregisterWriter={ssh.unregisterWriter}
            onDisconnect={() => ssh.disconnect(session.id)}
            onReconnect={() => void reconnect(session.id, session.title)}
            onClose={() => closeSession(session.id)}
          />
        ))}
      </main>

      {/* A terminal wants the whole screen; the back arrow in the app bar leaves it. */}
      {!(state.tab === "ssh" && openSessionId !== null) && <TabBar active={state.tab} onSelect={selectTab} />}

      {ssh.hostKeyPrompt && (
        <HostKeyDialog
          state={ssh.hostKeyPrompt}
          hostId={ssh.sessions.find((session) => session.id === ssh.hostKeyPrompt?.prompt.session_id)?.hostId}
          hostName={ssh.sessions.find((session) => session.id === ssh.hostKeyPrompt?.prompt.session_id)?.title}
          onRespond={(accept, remember) => void ssh.respondHostKey(accept, remember)}
          onDismiss={ssh.clearHostKeyPrompt}
        />
      )}

      {drawerOpen && (
        <CategoryDrawer
          items={data.items}
          folders={data.folders}
          view={view}
          onPick={(next) => {
            setView((previous) => ({ ...previous, ...next }));
            setDrawerOpen(false);
          }}
          onClose={() => setDrawerOpen(false)}
        />
      )}
    </div>
  );
}
