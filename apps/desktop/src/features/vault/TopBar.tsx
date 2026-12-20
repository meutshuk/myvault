import { useEffect, useRef } from "react";

import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { hasCommandKey, shortcutLabel } from "../../lib/platform";

type Props = {
  email: string | null;
  /** Search only makes sense while the vault list is on screen. */
  search: { query: string; onQuery: (query: string) => void } | null;
  onNewItem: () => void;
};

export function BrandMark({ size = "small" }: { size?: "small" | "large" }) {
  return (
    <span className={`brand-mark brand-mark-${size}`} aria-hidden="true">
      <Icon name="brand" size={size === "large" ? 20 : 18} />
    </span>
  );
}

export function TopBar({ email, search, onNewItem }: Props) {
  const searchRef = useRef<HTMLInputElement>(null);
  const searching = search !== null;

  // Cmd/Ctrl+K and Cmd/Ctrl+F jump to search from anywhere in the vault.
  useEffect(() => {
    if (!searching) return;
    function onKeyDown(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      if (hasCommandKey(event) && !event.altKey && (key === "k" || key === "f")) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searching]);

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <BrandMark />
        <span className="brand-name">MyVault</span>
        <span className="status-chip">
          <span className="status-dot" aria-hidden="true" />
          Unlocked
        </span>
      </div>

      {search && (
        <div className="topbar-search">
          <Icon name="search" />
          <input
            ref={searchRef}
            type="search"
            aria-label="Search the vault"
            placeholder="Search logins, SSH hosts, keys, or notes…"
            value={search.query}
            onChange={(event) => search.onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && search.query) {
                event.preventDefault();
                search.onQuery("");
              }
            }}
          />
          <kbd aria-hidden="true">{shortcutLabel("K")}</kbd>
        </div>
      )}

      <div className="topbar-end">
        {email && <span className="topbar-email mono">{email}</span>}
        <Button variant="primary" onClick={onNewItem}>
          <Icon name="plus" />
          New item
        </Button>
      </div>
    </header>
  );
}
