import { useEffect, useRef } from "react";

import { exit, onBackButtonPress } from "@tauri-apps/api/app";

/**
 * Takes over the Android back button. `handle` returns true when the app dealt with the
 * press (closed a screen); false means there is nothing left to close, so the app exits.
 * Outside Android the handler is never called.
 */
export function useBackButton(handle: () => boolean) {
  const handleRef = useRef(handle);
  useEffect(() => {
    handleRef.current = handle;
  }, [handle]);

  useEffect(() => {
    const listener = onBackButtonPress(() => {
      if (!handleRef.current()) void exit(0);
    }).catch(() => null);
    return () => {
      void listener.then((handle) => handle?.unregister());
    };
  }, []);
}
