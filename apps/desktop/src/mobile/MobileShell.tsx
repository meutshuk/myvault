import { useCallback } from "react";

import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { api } from "../lib/ipc";
import { canGoBack, useMobileNav } from "./navigation";
import { TabBar } from "./TabBar";
import { useBackButton } from "./useBackButton";
import "./mobile.css";

type Props = { onLocked: () => void };

/**
 * The phone layout once the vault is open: an app bar, one screen at a time, and the
 * bottom tabs. The tab screens are filled in by later tasks (list in 7.4, editors in
 * 7.5, generator and settings in 7.6); until then each shows what is coming.
 */
export function MobileShell({ onLocked }: Props) {
  const { state, selectTab, back } = useMobileNav();
  const current = state.stack[state.stack.length - 1];
  const showBack = state.stack.length > 1;

  const handleBack = useCallback(() => {
    if (!canGoBack(state)) return false;
    back();
    return true;
  }, [state, back]);
  useBackButton(handleBack);

  const lock = async () => {
    await api.vaultLock();
    onLocked();
  };

  return (
    <div className="m-shell">
      <header className="m-appbar">
        {showBack && (
          <button type="button" className="m-appbar-back" aria-label="Back" onClick={back}>
            <Icon name="back" size={24} />
          </button>
        )}
        <h1 className="m-appbar-title">{current.title}</h1>
      </header>

      <main className="m-screen" aria-label={current.title}>
        {state.tab === "settings" && state.stack.length === 1 ? (
          <div className="m-placeholder">
            <p className="muted">Account, sync, auto-lock and autofill settings arrive in task 7.6.</p>
            <Button variant="tonal" onClick={() => void lock()}>
              <Icon name="lock" size={18} /> Lock vault
            </Button>
          </div>
        ) : (
          <div className="m-placeholder">
            <p className="muted">
              {state.tab === "vault"
                ? "Your items appear here in task 7.4."
                : "The password generator arrives in task 7.6."}
            </p>
          </div>
        )}
      </main>

      <TabBar active={state.tab} onSelect={selectTab} />
    </div>
  );
}
