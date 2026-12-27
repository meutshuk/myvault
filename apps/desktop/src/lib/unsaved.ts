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

/** Where an editor reports itself. Outside a shell nobody listens. */
export const EditorContext = createContext<(handle: EditorHandle | null) => void>(() => {});

/**
 * Tells the shell whether this editor holds unsaved changes. `values` is everything the
 * person can change; it counts as changed once it differs from what the editor opened with.
 */
export function useReportUnsaved(values: unknown, name: string, save: () => Promise<boolean>) {
  const report = useContext(EditorContext);
  const now = JSON.stringify(values);
  const [opened] = useState(now);

  useEffect(() => {
    report({ dirty: now !== opened, name: name.trim(), save });
  });
  useEffect(() => () => report(null), [report]);
}

export type PendingLeave = { name: string; next: () => void };

/**
 * One guard for every way out of an editor. `leave` runs `next` at once when nothing is
 * unsaved, and otherwise holds it until the person has chosen.
 */
export function useUnsavedGuard() {
  const editor = useRef<EditorHandle | null>(null);
  const [pending, setPending] = useState<PendingLeave | null>(null);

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

  const save = useCallback(async () => {
    const saved = (await editor.current?.save()) ?? true;
    setPending(null);
    if (saved) pending?.next();
  }, [pending]);

  return { report, leave, pending, stay, discard, save };
}
