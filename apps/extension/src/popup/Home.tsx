import { useMemo, useState } from "react";

import { BottomNav, BrandHeader, PopupShell, type NavTab } from "../ui";
import { useItems } from "./hooks";
import { send, type Status } from "./ipc";
import { Detail } from "./screens/Detail";
import { Vault, VaultActions } from "./screens/Vault";

type View = { name: "list" } | { name: "detail"; id: string } | { name: "edit"; id: string | null };

/** The unlocked popup. Each screen is added with its design. */
export function Home({ onChange }: { status: Status; onChange: () => void }) {
  const [tab, setTab] = useState<NavTab>("vault");
  const [view, setView] = useState<View>({ name: "list" });
  const { items, reload } = useItems();
  const entry = useMemo(
    () => (view.name === "detail" ? (items?.find((candidate) => candidate.id === view.id) ?? null) : null),
    [items, view],
  );

  async function lock() {
    await send({ type: "lock" }).catch(() => {});
    onChange();
  }

  if (view.name === "detail" && entry && items) {
    const folder = items.find((candidate) => candidate.id === entry.folder_id);
    return (
      <Detail
        entry={entry}
        folderName={folder?.name ?? null}
        onBack={() => setView({ name: "list" })}
        onEdit={() => setView({ name: "edit", id: entry.id })}
        onDeleted={() => {
          reload();
          setView({ name: "list" });
        }}
      />
    );
  }

  return (
    <PopupShell
      header={<BrandHeader>{tab === "vault" ? <VaultActions onNew={() => setView({ name: "edit", id: null })} onLock={lock} /> : null}</BrandHeader>}
      footer={<BottomNav active={tab} onSelect={setTab} />}
    >
      {tab === "vault" && items ? <Vault items={items} onOpen={(id) => setView({ name: "detail", id })} /> : null}
    </PopupShell>
  );
}
