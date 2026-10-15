export type Filter = "all" | "login" | "note" | "ssh";

type Props = {
  counts: Record<Filter, number>;
  filter: Filter;
  onFilter: (filter: Filter) => void;
  onNewItem: () => void;
  onAccount: () => void;
  onImpex: () => void;
  onSettings: () => void;
  onLock: () => void;
};

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All items" },
  { key: "login", label: "Logins" },
  { key: "note", label: "Notes" },
  { key: "ssh", label: "SSH" },
];

export function Rail({ counts, filter, onFilter, onNewItem, onAccount, onImpex, onSettings, onLock }: Props) {
  return (
    <nav className="rail" aria-label="Vault">
      <div className="rail-head">
        <h1 className="wordmark">MyVault</h1>
      </div>

      {FILTERS.map((entry) => (
        <button
          key={entry.key}
          type="button"
          className="filter"
          aria-pressed={filter === entry.key}
          onClick={() => onFilter(entry.key)}
        >
          {entry.label}
          <span className="filter-count">{counts[entry.key]}</span>
        </button>
      ))}

      <div className="rail-actions">
        <button type="button" className="btn btn-primary" onClick={onNewItem}>
          New item
        </button>
        <button type="button" className="btn btn-quiet" onClick={onAccount}>
          Account
        </button>
        <button type="button" className="btn btn-quiet" onClick={onImpex}>
          Import / Export
        </button>
        <button type="button" className="btn btn-quiet" onClick={onSettings}>
          Settings
        </button>
        <button type="button" className="btn" onClick={onLock}>
          Lock vault
        </button>
      </div>
    </nav>
  );
}
