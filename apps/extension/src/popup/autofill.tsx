// What the popup says when Autofill could not fill the page, shown next to the button instead of
// silently closing. Shared by the list and the detail screen; the behaviour is `useAutofill`.
import { Icon } from "../ui";
import type { AutofillFailure } from "./activeTab";
import { HostAccess } from "./HostAccess";

const TEXT: Record<AutofillFailure, string> = {
  unreachable:
    "MyVault can't reach this page, so it can't fill it. Reload the page and try again. Browser pages and extension stores never allow extensions.",
  locked: "The vault is locked. Unlock it and try again.",
  failed: "Couldn't fill this page. Try again.",
};

export function AutofillNotice({ failure }: { failure: AutofillFailure | null }) {
  if (!failure) return null;
  return (
    <div className="mv-stack">
      <p className="mv-note" role="alert">
        <Icon name="info" size={13} /> {TEXT[failure]}
      </p>
      {failure === "unreachable" ? <HostAccess /> : null}
    </div>
  );
}
