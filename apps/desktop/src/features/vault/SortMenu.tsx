import { Icon } from "../../components/Icon";
import { Menu } from "../../components/Menu";
import { SORT_LABELS, type SortOrder } from "./itemFilter";

type Props = { order: SortOrder; onChange: (order: SortOrder) => void };

export function SortMenu({ order, onChange }: Props) {
  return (
    <Menu
      className="btn btn-small btn-quiet"
      label={`Sort by: ${SORT_LABELS[order]}`}
      menuLabel="Sort by"
      options={(Object.keys(SORT_LABELS) as SortOrder[]).map((key) => ({
        key,
        label: SORT_LABELS[key],
        checked: key === order,
        onSelect: () => onChange(key),
      }))}
    >
      {SORT_LABELS[order]}
      <Icon name="chevronDown" size={16} />
    </Menu>
  );
}
