// The menu shown under a field. It is a page of this extension inside a frame, so the web page
// cannot read it or script it. It is built with React and text only, never innerHTML.
import { useEffect, useRef, useState } from "react";
import { browser } from "wxt/browser";

import type { IndexEntry } from "../background/index";
import type { MenuKind, Reply } from "../background/messages";
import { Glyph, Icon } from "../ui";

type MenuState = { state: "signed_out" | "locked" | "unlocked"; kind: MenuKind; host: string; items: IndexEntry[] };

async function ask<T>(message: unknown): Promise<T | null> {
  try {
    const reply = (await browser.runtime.sendMessage(message)) as Reply<T> | undefined;
    return reply?.ok ? reply.data : null;
  } catch {
    return null;
  }
}

const TITLES: Record<MenuKind, string> = { login: "Logins for", otp: "One-time code for", card: "Cards" };

export function InlineMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void ask<MenuState>({ type: "menu_state" }).then((state) => live && setMenu(state));
    return () => {
      live = false;
    };
  }, []);

  // Tell the page how tall the menu is, so it does not cover more of the page than it needs.
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const report = () => void ask({ type: "menu_size", height: Math.ceil(node.getBoundingClientRect().height) + 8 });
    report();
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }, [menu]);

  function close() {
    void ask({ type: "menu_close" });
  }

  async function pick(id: string) {
    await ask({ type: "menu_pick", itemId: id });
    close();
  }

  async function unlock() {
    try {
      await browser.action.openPopup();
    } catch {
      // Not allowed in this browser: the toolbar button does the same.
    }
    close();
  }

  if (!menu) return <div ref={root} className="mv-menu" />;

  return (
    <div ref={root} className="mv-menu" role="menu" aria-label="MyVault">
      <div className="mv-menu-head">
        <span>
          {TITLES[menu.kind]}
          {menu.kind === "card" ? "" : ` ${menu.host}`}
        </span>
        <button type="button" className="mv-menu-x" aria-label="Close" onClick={close}>
          <Icon name="close" size={14} />
        </button>
      </div>
      {menu.state !== "unlocked" ? (
        <button type="button" className="mv-menu-row" role="menuitem" onClick={unlock}>
          <Icon name="unlock" size={16} />
          <span className="mv-row-text">
            <span className="mv-row-title">{menu.state === "signed_out" ? "Sign in to MyVault" : "Unlock MyVault"}</span>
          </span>
        </button>
      ) : menu.items.length === 0 ? (
        <p className="mv-menu-empty">{menu.kind === "card" ? "No saved cards." : "No saved login for this site."}</p>
      ) : (
        menu.items.map((entry) => (
          <button key={entry.id} type="button" className="mv-menu-row" role="menuitem" onClick={() => pick(entry.id)}>
            <Glyph icon={entry.item_type === "card" ? "card" : "login"} image={entry.icon} size={16} />
            <span className="mv-row-text">
              <span className="mv-row-title">{entry.name}</span>
              <span className="mv-row-sub">{entry.subtitle ?? entry.username ?? ""}</span>
            </span>
          </button>
        ))
      )}
    </div>
  );
}
