import { useCallback, useState } from "react";

import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import type { ItemView } from "../features/vault/itemFilter";
import { api, type Settings } from "../lib/ipc";
import { CategoryDrawer } from "./CategoryDrawer";
import { ItemScreen } from "./ItemScreen";
import { canGoBack, itemIdOf, itemRoute, useMobileNav } from "./navigation";
import { TabBar } from "./TabBar";
import { useBackButton } from "./useBackButton";
import { useVaultItems } from "./useVaultItems";
import { VaultListScreen } from "./VaultListScreen";
import "./mobile.css";

const DEFAULT_CLEAR_SECS = 45;

type Props = {
  settings?: Settings | null;
  onLocked: () => void;
};

/**
 * The phone layout once the vault is open: an app bar, one screen at a time, and the
 * bottom tabs. The vault tab lists and opens items; the editors arrive in 7.5, and the
 * generator and settings screens in 7.6, so those two show what is coming.
 */
export function MobileShell({ settings = null, onLocked }: Props) {
  const { state, selectTab, push, back } = useMobileNav();
  const data = useVaultItems();
  const [view, setView] = useState<ItemView>({ filter: "all", folderId: null, query: "" });
  const [drawerOpen, setDrawerOpen] = useState(false);

  const current = state.stack[state.stack.length - 1];
  const itemId = itemIdOf(current);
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
        <h1 className="m-appbar-title">{current.title}</h1>
      </header>

      <main className="m-screen" aria-label={current.title}>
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
            {itemId && (
              <ItemScreen
                id={itemId}
                items={data.items}
                folders={data.folders}
                copyClearSecs={settings?.clipboard_clear_secs ?? DEFAULT_CLEAR_SECS}
                revision={data.revision}
                onChanged={() => void data.reload()}
                onDeleted={() => {
                  back();
                  void data.reload();
                }}
              />
            )}
          </>
        )}
        {state.tab === "settings" && (
          <div className="m-pane m-placeholder">
            <p className="muted">Account, sync, auto-lock and autofill settings arrive in task 7.6.</p>
            <Button variant="tonal" onClick={() => void lock()}>
              <Icon name="lock" size={18} /> Lock vault
            </Button>
          </div>
        )}
        {state.tab === "generator" && (
          <div className="m-pane m-placeholder">
            <p className="muted">The password generator arrives in task 7.6.</p>
          </div>
        )}
      </main>

      <TabBar active={state.tab} onSelect={selectTab} />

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
