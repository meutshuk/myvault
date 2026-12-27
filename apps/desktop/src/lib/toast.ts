import { createContext, useContext } from "react";

import { toMessage } from "./ipc";

/** Says one thing at the bottom of the window; with `undo`, it offers to take it back. */
export type Say = (text: string, undo?: () => void) => void;

/** Provided by `ToastProvider`. Without one, nothing is shown. */
export const ToastContext = createContext<Say>(() => {});

export function useSay(): Say {
  return useContext(ToastContext);
}

/** "Couldn’t restore GitHub: item not found." */
export function couldNot(what: string, error: unknown): string {
  return `Couldn’t ${what}: ${toMessage(error).replace(/\.$/, "")}.`;
}
