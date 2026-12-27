import { useCallback } from "react";

import { api, toMessage } from "../../lib/ipc";
import { couldNot, useSay } from "../../lib/toast";
import { COPY_LABEL, fieldNoun, type CopyField } from "./detail/copy";

/** What the Rust core says when the field is empty. */
const NOTHING_TO_COPY = "nothing to copy";

export type CopyItemField = (id: string, field: CopyField) => void;

/** "Password copied. It clears in 45 s." */
export function copiedText(what: string, clearSecs: number): string {
  return `${what} copied. It clears in ${clearSecs} s.`;
}

/** Asks Rust to put one field of an item on the clipboard, and says how it went. */
export function useCopyField(clearSecs: number): CopyItemField {
  const say = useSay();
  return useCallback(
    (id, field) => {
      api
        .itemCopyField(id, field)
        .then(() => say(copiedText(COPY_LABEL[field], clearSecs)))
        .catch((err) =>
          say(
            toMessage(err) === NOTHING_TO_COPY
              ? `There is no ${fieldNoun(field)} saved to copy.`
              : couldNot(`copy the ${fieldNoun(field)}`, err),
          ),
        );
    },
    [say, clearSecs],
  );
}
