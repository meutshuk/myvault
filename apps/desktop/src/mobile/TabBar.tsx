import { cx } from "../lib/cx";
import { Icon, type IconName } from "../components/Icon";
import { TABS, TAB_TITLES, type Tab } from "./navigation";

const TAB_ICONS: Record<Tab, IconName> = {
  home: "home",
  vault: "all",
  ssh: "terminal",
  generator: "generate",
  settings: "settings",
};

type Props = { active: Tab; onSelect: (tab: Tab) => void };

/** The bottom navigation: one button per tab. */
export function TabBar({ active, onSelect }: Props) {
  return (
    <nav className="m-tabbar" aria-label="Main">
      {TABS.map((tab) => (
        <button
          key={tab}
          type="button"
          className={cx("m-tab", tab === active && "is-active")}
          aria-current={tab === active ? "page" : undefined}
          onClick={() => onSelect(tab)}
        >
          <span className="m-tab-icon">
            <Icon name={TAB_ICONS[tab]} size={24} />
          </span>
          <span className="m-tab-label">{TAB_TITLES[tab]}</span>
        </button>
      ))}
    </nav>
  );
}
