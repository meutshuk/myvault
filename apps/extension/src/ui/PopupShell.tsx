import type { ReactNode, Ref, UIEventHandler } from "react";

import { IconButton } from "./Button";
import { Icon, type IconName } from "./Icon";

export type NavTab = "vault" | "generator" | "settings";

const TABS: { id: NavTab; label: string; icon: IconName }[] = [
  { id: "vault", label: "Vault", icon: "all" },
  { id: "generator", label: "Generator", icon: "generate" },
  { id: "settings", label: "Settings", icon: "settings" },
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
          <span className="mv-nav-icon">
            <Icon name={tab.icon} size={20} />
          </span>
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

type ScreenHeaderProps = {
  /** Left out where the screen itself names what it shows. */
  title?: string;
  onBack: () => void;
  /** Actions on the right. */
  children?: ReactNode;
};

/** The header of a sub-screen: a back arrow, its title, and actions on the right. */
export function ScreenHeader({ title, onBack, children }: ScreenHeaderProps) {
  return (
    <header className="mv-header has-back">
      <div className="mv-header-start">
        <IconButton icon="back" label="Back" onClick={onBack} />
        {title ? <h1 className="mv-screen-title">{title}</h1> : null}
      </div>
      <div className="mv-header-actions">{children}</div>
    </header>
  );
}

type PopupShellProps = {
  header: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** The part that scrolls. */
  bodyRef?: Ref<HTMLElement>;
  onScroll?: UIEventHandler<HTMLElement>;
  /** A list that runs from edge to edge, instead of padded cards. */
  flush?: boolean;
};

/** The popup frame: a fixed size, a scrolling body and an optional footer. */
export function PopupShell({ header, children, footer, bodyRef, onScroll, flush = false }: PopupShellProps) {
  return (
    <div className="mv-popup">
      {header}
      <main ref={bodyRef} onScroll={onScroll} className={`mv-body${flush ? " is-flush" : ""}`}>
        {children}
      </main>
      {footer}
    </div>
  );
}
