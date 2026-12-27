import { useEffect, useRef } from "react";

import { Icon } from "../../components/Icon";
import type { ItemType } from "../../lib/ipc";
import { hasCommandKey, shortcutLabel } from "../../lib/platform";
import { NewItemMenu } from "./NewItemMenu";

type Props = {
  email: string | null;
  /** Left out while a terminal is in front: it needs the search shortcuts for itself. */
  search: { query: string; onQuery: (query: string) => void } | null;
  onNew: (type: ItemType) => void;
};

export function BrandMark({ size = "small" }: { size?: "small" | "large" }) {
  return (
    <span className={`brand-mark brand-mark-${size}`} aria-hidden="true">
      <Icon name="brand" size={size === "large" ? 20 : 18} />
    </span>
  );
}

export function TopBar({ email, search, onNew }: Props) {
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
      </div>

      {search && (
        <div className="topbar-search">
          <Icon name="search" />
          <input
            ref={searchRef}
            type="search"
            aria-label="Search the vault"
            placeholder="Search logins, hosts, keys and notes"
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
        <NewItemMenu className="btn btn-primary" onNew={onNew}>
          <Icon name="plus" />
          New item
        </NewItemMenu>
      </div>
    </header>
  );
}
