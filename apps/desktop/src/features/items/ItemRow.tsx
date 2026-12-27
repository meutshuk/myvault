import { IconButton } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { ItemGlyph } from "../../components/ItemGlyph";
import type { ItemIndexEntry } from "../../lib/ipc";
import { itemSubtitle } from "../../lib/kinds";
import { isPasswordProblem, problemReason, useSecurity } from "../../lib/security";
import type { RowAction } from "./rowActions";
import "./item-row.css";

type Props = {
  item: ItemIndexEntry;
  /** The open item in a list that stays beside it. */
  current?: boolean;
  /** Shown at the right edge until the actions take its place. */
  time?: string;
  actions: RowAction[];
  onOpen: (id: string) => void;
};

/** One item in any list: a button that opens it, and buttons that act on it. */
export function ItemRow({ item, current, time, actions, onOpen }: Props) {
  const { check, nameOf } = useSecurity();
  const problem = check?.problems[item.id]?.find((one) => isPasswordProblem(one.kind));
  const warning = problem && problemReason(problem, nameOf);
  return (
    <div className="row">
      <button type="button" className="row-open" aria-current={current} onClick={() => onOpen(item.id)}>
        <ItemGlyph type={item.item_type} icon={item.icon} />
        <span className="row-text">
          <span className="row-name">
            <b>{item.name}</b>
            {item.favorite && (
              <span className="row-star" role="img" aria-label="Favorite">
                <Icon name="starFill" size={14} />
              </span>
            )}
          </span>
          <span className="row-sub">{itemSubtitle(item)}</span>
        </span>
        {problem && (
          <span
            className={`row-warning${problem.kind === "leaked" ? " is-bad" : ""}`}
            role="img"
            aria-label={warning}
            title={warning}
          >
            <Icon name="warning" size={18} />
          </span>
        )}
        {time && <span className="row-time">{time}</span>}
      </button>
      {actions.length > 0 && (
        <span className="row-acts">
          {actions.map((action) => (
            <IconButton key={action.icon} icon={action.icon} label={action.label} onClick={action.run} />
          ))}
        </span>
      )}
    </div>
  );
}
