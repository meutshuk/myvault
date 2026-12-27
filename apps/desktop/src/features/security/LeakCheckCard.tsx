import type { ReactNode } from "react";

import { Button } from "../../components/Button";
import { formatRelative } from "../../lib/format";
import { useSecurity } from "../../lib/security";
import { useNow } from "../../lib/useNow";

/** The leak check, which is off until it is turned on here or in Settings. */
export function LeakCheckCard() {
  const { check, leaks, turnOnLeaks, turnOffLeaks, checkLeaksAgain } = useSecurity();
  const now = useNow(30_000);
  const status = check?.leak_check;

  if (!status) {
    return (
      <Card title="Check for leaked passwords">
        <p className="muted">
          MyVault can ask Have I Been Pwned whether a password is in a known leak. It sends the first 5 characters of a
          scrambled copy, never the password. The service can see your internet address. New passwords are checked when
          you save them, and all of them once a week.
        </p>
        <Button onClick={turnOnLeaks}>Turn on leak check</Button>
      </Card>
    );
  }
  if (leaks === "checking") {
    return (
      <Card title="Checking for leaks…">
        <p className="muted" role="status">
          This takes a few seconds. You can keep using MyVault.
        </p>
      </Card>
    );
  }
  if (leaks === "failed") {
    return (
      <Card
        title="Couldn’t reach the leak service"
        actions={
          <Button size="small" onClick={checkLeaksAgain}>
            Try again
          </Button>
        }
      >
        <p className="muted" role="status">
          You may be offline. The other checks below still work.
        </p>
      </Card>
    );
  }
  return (
    <Card
      title="Leak check is on"
      actions={
        <>
          <Button size="small" onClick={checkLeaksAgain}>
            Check again
          </Button>
          <Button variant="quiet" size="small" onClick={turnOffLeaks}>
            Turn off
          </Button>
        </>
      }
    >
      {status.checked_at !== null && (
        <p className="security-help">
          Last checked {formatRelative(new Date(status.checked_at * 1000), new Date(now))}
        </p>
      )}
    </Card>
  );
}

function Card({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className={`card leak-check${actions ? " has-actions" : ""}`} aria-label="Leak check">
      <div className="leak-check-text">
        <h2 className="list-heading">{title}</h2>
        {children}
      </div>
      {actions && <span className="leak-check-actions">{actions}</span>}
    </section>
  );
}
