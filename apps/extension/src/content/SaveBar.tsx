// "Save this login?" shown in the top corner of a page. It is a page of this extension in a
// frame, so the web page cannot read it, and it never receives the password: it only says yes or no.
import { useEffect, useState } from "react";
import { browser } from "wxt/browser";

import type { BarState, Reply } from "../background/messages";
import { Button, Glyph, Icon } from "../ui";

async function ask<T>(message: unknown): Promise<T | null> {
  try {
    const reply = (await browser.runtime.sendMessage(message)) as Reply<T> | undefined;
    return reply?.ok ? reply.data : null;
  } catch {
    return null;
  }
}

export function SaveBar() {
  const [state, setState] = useState<BarState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void ask<BarState>({ type: "bar_state" }).then((next) => {
      if (!live) return;
      if (next) setState(next);
      else void ask({ type: "bar_dismiss" });
    });
    return () => {
      live = false;
    };
  }, []);

  async function save() {
    setBusy(true);
    await ask({ type: "bar_save" });
  }

  async function unlock() {
    try {
      await browser.action.openPopup();
    } catch {
      // The toolbar button does the same.
    }
  }

  if (!state) return null;
  const title = state.mode === "update" ? "Update password?" : state.mode === "locked" ? "Unlock to save this login" : "Save this login?";
  return (
    <div className="mv-menu mv-bar" role="dialog" aria-label={title}>
      <div className="mv-menu-head">
        <span className="mv-bar-title">
          <Icon name="brand" size={14} /> MyVault
        </span>
        <button type="button" className="mv-menu-x" aria-label="Not now" onClick={() => ask({ type: "bar_dismiss" })}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="mv-bar-site">
        {state.icon ? (
          <span className="mv-bar-glyph">
            <Glyph icon="login" image={state.icon} size={24} />
          </span>
        ) : null}
        <p className="mv-bar-text">
          <strong>{title}</strong>
          <span>
            {state.username ? `${state.username} · ` : ""}
            {state.host}
            {state.mode === "update" ? ` (${state.name})` : ""}
          </span>
        </p>
      </div>
      <div className="mv-chips">
        {state.mode === "locked" ? (
          <Button compact icon="unlock" onClick={unlock}>
            Unlock
          </Button>
        ) : (
          <Button compact icon="check" onClick={save} disabled={busy}>
            {state.mode === "update" ? "Update" : "Save"}
          </Button>
        )}
        <Button compact variant="secondary" onClick={() => ask({ type: "bar_dismiss" })}>
          Not now
        </Button>
        <Button compact variant="ghost" onClick={() => ask({ type: "bar_never" })}>
          Never for this site
        </Button>
      </div>
    </div>
  );
}
