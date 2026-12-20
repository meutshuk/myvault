import type { ReactNode } from "react";

import { IconButton } from "./Button";
import { Icon } from "./Icon";

export type NavTab = "vault" | "generator" | "settings";

const TABS: { id: NavTab; label: string; icon: "all" | "login" | "tune" }[] = [
  { id: "vault", label: "Vault", icon: "all" },
  { id: "generator", label: "Generator", icon: "login" },
  { id: "settings", label: "Settings", icon: "tune" },
];

/** The bottom navigation of the popup: Vault, Generator, Settings. */
export function BottomNav({ active, onSelect }: { active: NavTab; onSelect: (tab: NavTab) => void }) {
  return (
    <nav className="mv-nav" aria-label="Main">
      {TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className="mv-nav-tab"
          aria-current={tab.id === active ? "page" : undefined}
          onClick={() => onSelect(tab.id)}
        >
          <Icon name={tab.icon} size={18} />
          {tab.label}
        </button>
      ))}
    </nav>
  );
}

/** The header of the main screens: brand on the left, actions on the right. */
export function BrandHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="mv-header">
      <div className="mv-brand">
        <span className="mv-brand-mark">
          <Icon name="brand" size={16} />
        </span>
        <span className="mv-brand-name">MyVault</span>
      </div>
      <div className="mv-header-actions">{children}</div>
    </header>
  );
}

/** The header of a sub-screen: a back arrow, the title, and one action on the right. */
export function ScreenHeader({
  title,
  onBack,
  action,
}: {
  title: string;
  onBack: () => void;
  action?: ReactNode;
}) {
  return (
    <header className="mv-header">
      <div className="mv-header-start">
        <IconButton icon="back" label="Back" onClick={onBack} />
        <h1 className="mv-screen-title">{title}</h1>
      </div>
      <div className="mv-header-actions">{action}</div>
    </header>
  );
}

/** The popup frame: a fixed width, a scrolling body and an optional footer. */
export function PopupShell({ header, children, footer }: { header: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="mv-popup">
      {header}
      <main className="mv-body">{children}</main>
      {footer}
    </div>
  );
}
