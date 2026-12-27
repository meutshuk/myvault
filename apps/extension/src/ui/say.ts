import { createContext, useContext } from "react";

/** Says one thing at the bottom of the popup; with `undo`, it offers to take it back. */
export type Say = (text: string, undo?: () => void) => void;

/** Provided by `ToastProvider`. Without one, nothing is shown. */
export const ToastContext = createContext<Say>(() => {});

export function useSay(): Say {
  return useContext(ToastContext);
}
