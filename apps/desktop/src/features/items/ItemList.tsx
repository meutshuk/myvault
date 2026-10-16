import type { ItemIndexEntry } from "../../lib/ipc";

export type SshSubFilter = "all" | "host" | "key";

type Props = {
  items: ItemIndexEntry[];
  selectedId: string | null;
  query: string;
  onQuery: (query: string) => void;
  onSelect: (id: string) => void;
  filter?: string;
  sshSubFilter?: SshSubFilter;
  onSshSubFilter?: (sub: SshSubFilter) => void;
  sshCounts?: { all: number; hosts: number; keys: number };
};

export function ItemList({
  items,
  selectedId,
  query,
  onQuery,
  onSelect,
  filter,
  sshSubFilter = "all",
  onSshSubFilter,
  sshCounts,
}: Props) {
  return (
    <section className="list" aria-label="Items">
      <div className="list-head">
        <input
          className="input"
          type="search"
          placeholder="Search"
          aria-label="Search items"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
        {filter === "ssh" && sshCounts && (
          <div className="segmented-control" role="group" aria-label="SSH Filter">
            <button
              type="button"
              className={`segmented-btn${sshSubFilter === "all" ? " is-active" : ""}`}
              onClick={() => onSshSubFilter?.("all")}
            >
              All SSH ({sshCounts.all})
            </button>
            <button
              type="button"
              className={`segmented-btn${sshSubFilter === "host" ? " is-active" : ""}`}
              onClick={() => onSshSubFilter?.("host")}
            >
              Servers ({sshCounts.hosts})
            </button>
            <button
              type="button"
              className={`segmented-btn${sshSubFilter === "key" ? " is-active" : ""}`}
              onClick={() => onSshSubFilter?.("key")}
            >
              Keys ({sshCounts.keys})
            </button>
          </div>
        )}
      </div>
      <div className="list-rows">
        {items.map((item) => {
          const sub = item.subtitle ?? item.username;
          return (
            <button
              key={item.id}
              type="button"
              className="row"
              aria-current={item.id === selectedId}
              onClick={() => onSelect(item.id)}
            >
              <div className="row-main">
                <span className="row-icon" aria-hidden="true">
                  {item.item_type === "ssh_host"
                    ? "🖥️"
                    : item.item_type === "ssh_key"
                      ? "🗝️"
                      : item.item_type === "note"
                        ? "📝"
                        : "🔑"}
                </span>
                <div className="row-details">
                  <div className="row-title-line">
                    <span className="row-name">{item.name}</span>
                    {item.item_type === "ssh_host" && (
                      <span className="item-badge badge-host">HOST</span>
                    )}
                    {item.item_type === "ssh_key" && (
                      <span className="item-badge badge-key">KEY</span>
                    )}
                  </div>
                  {sub && <span className="row-sub">{sub}</span>}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

