import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

/** What an open editor tells the screen around it. */
export type EditorHandle = {
  /** Something was typed that is not saved. */
  dirty: boolean;
  /** What the item is called right now, for the question. */
  name: string;
  /** Saves; false when it could not, and the editor shows why. */
  save: () => Promise<boolean>;
};

/** Where an editor reports itself. */
export const EditorContext = createContext<(handle: EditorHandle | null) => void>(() => {});

/** Tells the popup whether this editor holds unsaved changes. */
export function useReportUnsaved({ dirty, name, save }: EditorHandle) {
  const report = useContext(EditorContext);
  useEffect(() => {
    report({ dirty, name: name.trim(), save });
  });
  useEffect(() => () => report(null), [report]);
}

/**
 * One guard for every way out of an editor. `leave` runs `next` at once when nothing is
 * unsaved, and otherwise holds it until the person has chosen.
 */
export function useUnsavedGuard() {
  const editor = useRef<EditorHandle | null>(null);
  const [pending, setPending] = useState<{ name: string; next: () => void } | null>(null);

  const report = useCallback((handle: EditorHandle | null) => {
    editor.current = handle;
  }, []);

  const leave = useCallback((next: () => void) => {
    const handle = editor.current;
    if (handle?.dirty) setPending({ name: handle.name, next });
    else next();
  }, []);

  const stay = useCallback(() => setPending(null), []);

  const discard = useCallback(() => {
    editor.current = null;
    setPending(null);
    pending?.next();
  }, [pending]);

  /** Saving leaves the editor by itself, so there is nothing more to do when it worked. */
  const save = useCallback(async () => {
    await editor.current?.save();
    setPending(null);
  }, []);

  return { report, leave, pending, stay, discard, save };
}
