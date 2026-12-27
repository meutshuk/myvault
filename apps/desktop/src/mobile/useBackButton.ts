import { useEffect, useRef } from "react";

import { exit, onBackButtonPress } from "@tauri-apps/api/app";

/** Closes the menu or dialog in front, if there is one, the way Escape does on a keyboard. */
function closeOverlay(): boolean {
  const overlay = document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]');
  overlay?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  return overlay !== null;
}

/**
 * Takes over the Android back button. An open menu or dialog closes first. Then `handle`
 * returns true when the app dealt with the press (closed a screen); false means there is
 * nothing left to close, so the app exits. Outside Android the handler is never called.
 */
export function useBackButton(handle: () => boolean) {
  const handleRef = useRef(handle);
  useEffect(() => {
    handleRef.current = handle;
  });

  useEffect(() => {
    const listener = onBackButtonPress(() => {
      if (!closeOverlay() && !handleRef.current()) void exit(0);
    }).catch(() => null);
    return () => {
      void listener.then((handle) => handle?.unregister());
    };
  }, []);
}
