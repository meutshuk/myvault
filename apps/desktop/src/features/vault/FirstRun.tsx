import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import type { ItemType } from "../../lib/ipc";
import { KIND_ORDER, KINDS } from "../../lib/kinds";
import "./first-run.css";

type Props = {
  onImport: () => void;
  onNew: (type: ItemType) => void;
};

/** What a vault with nothing in it shows: bring logins over, or add something by hand. */
export function FirstRun({ onImport, onNew }: Props) {
  return (
    <div className="first-run">
      <h1 className="page-title">Your vault is ready</h1>
      <p className="muted">
        Bring your logins over from another password manager, or add your first one by hand.
      </p>
      <div className="first-run-actions">
        <Button variant="primary" onClick={onImport}>
          <Icon name="upload" />
          Import logins
        </Button>
        <Button onClick={() => onNew("login")}>
          <Icon name="plus" />
          Add a login
        </Button>
      </div>
      <div className="first-run-kinds">
        <p className="hint">Or start with something else</p>
        {KIND_ORDER.filter((type) => type !== "login").map((type) => (
          <Button key={type} variant="quiet" onClick={() => onNew(type)}>
            <Icon name={KINDS[type].icon} />
            {KINDS[type].one}
          </Button>
        ))}
      </div>
    </div>
  );
}
