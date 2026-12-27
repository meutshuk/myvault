import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { problemAlert, useSecurity } from "../../lib/security";
import "./security.css";

type Props = {
  id: string;
  /** How many websites the login has. */
  websites: number;
  onEdit: () => void;
};

/** The most serious problem of an open login, with the way to fix it. */
export function ItemAlert({ id, websites, onEdit }: Props) {
  const { check, nameOf } = useSecurity();
  const problem = check?.problems[id]?.find((one) => one.kind !== "code");
  if (!problem) return null;
  return (
    <div className={`item-alert${problem.kind === "leaked" ? " is-bad" : ""}`} role="note">
      <Icon name="warning" size={20} />
      <span className="item-alert-text">{problemAlert(problem, nameOf, websites)}</span>
      <Button size="small" onClick={onEdit}>
        {problem.kind === "http" ? "Edit website" : "Change password"}
      </Button>
    </div>
  );
}

/** Advice under a login's websites. Left out while there is something more serious to do. */
export function OneTimeCodeHint({ id }: { id: string }) {
  const { check } = useSecurity();
  if (check?.problems[id]?.[0]?.kind !== "code") return null;
  return <p className="security-help">This site supports one-time codes. Edit the login to add one.</p>;
}
