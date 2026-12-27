import { useMemo } from "react";

import { Button } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { Icon } from "../../components/Icon";
import { ItemGlyph } from "../../components/ItemGlyph";
import type { ItemIndexEntry, SecurityProblem } from "../../lib/ipc";
import {
  PROBLEM_GROUPS,
  checkedLabel,
  isPasswordProblem,
  problemReason,
  useSecurity,
  type ProblemKind,
} from "../../lib/security";
import { LeakCheckCard } from "./LeakCheckCard";
import "./security.css";

type Props = {
  items: ItemIndexEntry[];
  /** The phone names the screen in its bar instead. */
  showTitle?: boolean;
  onOpen: (id: string) => void;
  onChangePassword: (id: string) => void;
};

type Found = { item: ItemIndexEntry; problem: SecurityProblem };

/** Everything the password check found, most serious first, each with a way to fix or ignore it. */
export function SecurityView({ items, showTitle = true, onOpen, onChangePassword }: Props) {
  const { check, error, nameOf, ignore, showIgnored } = useSecurity();
  const groups = useMemo(() => {
    const byName = [...items].sort((a, b) => a.name.localeCompare(b.name));
    const found = (kind: ProblemKind): Found[] =>
      byName.flatMap((item) => {
        const problem = check?.problems[item.id]?.find((one) => one.kind === kind);
        return problem ? [{ item, problem }] : [];
      });
    return PROBLEM_GROUPS.map((group) => ({ ...group, rows: found(group.kind) })).filter(
      (group) => group.rows.length > 0,
    );
  }, [items, check]);

  return (
    <div className="wide-pane security">
      <header>
        {showTitle && <h1 className="page-title">Security</h1>}
        <p className="muted">{check ? checkedLabel(check.checked) : error ? "" : "Checking your passwords…"}</p>
      </header>
      {error && <ErrorText>Couldn’t check your passwords: {error}</ErrorText>}
      {check && (
        <>
          <LeakCheckCard />
          {groups.map((group) => (
            <section key={group.kind} className="card security-group" aria-labelledby={`security-${group.kind}`}>
              <header className="security-group-head">
                <span className={`security-dot is-${group.kind}`} aria-hidden="true" />
                <div>
                  <h2 className="list-heading" id={`security-${group.kind}`}>
                    {group.title}
                  </h2>
                  <p className="security-help">{group.help}</p>
                </div>
                <span className="list-heading">{group.rows.length}</span>
              </header>
              <ul className="security-rows">
                {group.rows.map(({ item, problem }) => (
                  <li key={item.id} className="security-row">
                    <button type="button" className="row-open" onClick={() => onOpen(item.id)}>
                      <ItemGlyph type={item.item_type} icon={item.icon} />
                      <span className="row-text">
                        <span className="row-name">
                          <b>{item.name}</b>
                        </span>
                        <span className="row-sub">{problemReason(problem, nameOf)}</span>
                      </span>
                    </button>
                    <span className="security-acts">
                      <Button
                        variant="quiet"
                        size="small"
                        aria-label={`Ignore this warning for ${item.name}`}
                        onClick={() => ignore(item.id, item.name, group.kind)}
                      >
                        Ignore
                      </Button>
                      {isPasswordProblem(group.kind) ? (
                        <Button
                          size="small"
                          aria-label={`Change password of ${item.name}`}
                          onClick={() => onChangePassword(item.id)}
                        >
                          Change password
                        </Button>
                      ) : (
                        <Button size="small" aria-label={`Open ${item.name}`} onClick={() => onOpen(item.id)}>
                          Open
                        </Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {groups.length === 0 && check.checked > 0 && (
            <div className="card panel-empty">
              <Icon name="shieldCheck" size={32} />
              <h2 className="list-heading">Nothing to fix</h2>
              <p className="muted">Your passwords are strong and none is used twice.</p>
            </div>
          )}
          {check.ignored > 0 && (
            <p className="security-help">
              {check.ignored === 1 ? "1 warning ignored" : `${check.ignored} warnings ignored`}.{" "}
              <Button variant="link" onClick={showIgnored}>
                Show again
              </Button>
            </p>
          )}
        </>
      )}
    </div>
  );
}
