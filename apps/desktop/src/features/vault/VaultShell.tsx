import { useCallback, useEffect, useMemo, useState } from "react";

import { api, toMessage, type ItemIndexEntry, type ItemPayload, type Settings } from "../../lib/ipc";
import { ItemDetail } from "../items/ItemDetail";
import { ItemEditor } from "../items/ItemEditor";
import { ItemList } from "../items/ItemList";
import { SettingsPanel } from "../settings/SettingsPanel";
import { Rail, type Filter } from "./Rail";

type View =
  | { mode: "detail" }
  | { mode: "editor"; id: string | null; item: ItemPayload | null }
  | { mode: "settings" };

type Props = {
  settings: Settings | null;
  onLocked: () => void;
};

const DEFAULT_SETTINGS: Settings = { auto_lock_secs: 300, clipboard_clear_secs: 45 };

export function VaultShell({ settings, onLocked }: Props) {
  const [items, setItems] = useState<ItemIndexEntry[]>([]);
  const [requestedId, setRequestedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<View>({ mode: "detail" });
  const [error, setError] = useState<string | null>(null);
  const effectiveSettings = settings ?? DEFAULT_SETTINGS;

  useEffect(() => {
    let active = true;
    api
      .itemList()
      .then((loaded) => {
        if (active) setItems(loaded);
      })
      .catch((err) => {
        if (active) setError(toMessage(err));
      });
    return () => {
      active = false;
    };
  }, []);

  const loadItems = useCallback(async () => {
    try {
      setItems(await api.itemList());
    } catch (err) {
      setError(toMessage(err));
    }
  }, []);

  const selectedId = useMemo(() => {
    if (requestedId && items.some((item) => item.id === requestedId)) {
      return requestedId;
    }
    return items[0]?.id ?? null;
  }, [items, requestedId]);

  const counts = useMemo(
    () => ({
      all: items.length,
      login: items.filter((item) => item.item_type === "login").length,
      note: items.filter((item) => item.item_type === "note").length,
    }),
    [items],
  );

  const visibleItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== "all" && item.item_type !== filter) return false;
      if (!needle) return true;
      return (
        item.name.toLowerCase().includes(needle) ||
        (item.username?.toLowerCase().includes(needle) ?? false)
      );
    });
  }, [items, filter, query]);

  async function lock() {
    try {
      await api.vaultLock();
    } finally {
      onLocked();
    }
  }

  async function saveItem(id: string | null, payload: ItemPayload) {
    const savedId = await api.itemSave(id, payload);
    await loadItems();
    setRequestedId(savedId);
    setView({ mode: "detail" });
  }

  function openNewItem() {
    setError(null);
    setView({ mode: "editor", id: null, item: null });
  }

  function renderContent() {
    if (view.mode === "settings") {
      return (
        <SettingsPanel
          settings={effectiveSettings}
          onSave={(next) => api.settingsSet(next)}
          onClose={() => setView({ mode: "detail" })}
        />
      );
    }
    if (view.mode === "editor") {
      return (
        <ItemEditor
          id={view.id}
          item={view.item}
          onSave={saveItem}
          onCancel={() => setView({ mode: "detail" })}
        />
      );
    }
    if (!selectedId) {
      return (
        <div className="empty">
          <p className="empty-title">Nothing saved yet</p>
          <p className="muted">Add a login or a secure note to get started.</p>
          <button type="button" className="btn btn-primary" onClick={openNewItem}>
            Add your first item
          </button>
        </div>
      );
    }
    return (
      <ItemDetail
        key={selectedId}
        id={selectedId}
        copyClearSecs={effectiveSettings.clipboard_clear_secs}
        onEdit={(payload) => {
          setError(null);
          setView({ mode: "editor", id: selectedId, item: payload });
        }}
        onDeleted={() => {
          setRequestedId(null);
          setView({ mode: "detail" });
          loadItems();
        }}
      />
    );
  }

  return (
    <div className="workbench">
      <Rail
        counts={counts}
        filter={filter}
        onFilter={setFilter}
        onNewItem={openNewItem}
        onSettings={() => setView({ mode: "settings" })}
        onLock={lock}
      />
      <ItemList
        items={visibleItems}
        selectedId={selectedId}
        query={query}
        onQuery={setQuery}
        onSelect={(id) => {
          setRequestedId(id);
          setView({ mode: "detail" });
        }}
      />
      <main className="content">
        {error && <p className="banner">{error}</p>}
        {renderContent()}
      </main>
    </div>
  );
}
