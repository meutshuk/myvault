import { useEffect, useMemo, useState } from "react";

import { BottomNav, BrandHeader, PopupShell, type NavTab } from "../ui";
import { useItems } from "./hooks";
import { send, type Status } from "./ipc";
import { activeTabUrl } from "./activeTab";
import { Detail } from "./screens/Detail";
import { Generator } from "./screens/Generator";
import { Settings } from "./screens/Settings";
import { Editor } from "./screens/Editor";
import { NewItem, type Kind } from "./screens/NewItem";
import { Vault, VaultActions } from "./screens/Vault";

type View =
  | { name: "list" }
  | { name: "detail"; id: string }
  | { name: "new" }
  | { name: "edit"; id: string | null; kind: Kind; prefillUrl?: string; prefillPassword?: string };

/** The unlocked popup. Each screen is added with its design. */
export function Home({ status, onChange }: { status: Status; onChange: () => void }) {
  const [tab, setTab] = useState<NavTab>("vault");
  const [view, setView] = useState<View>({ name: "list" });
  const { items, reload } = useItems();
  const [tabUrl, setTabUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    activeTabUrl().then((url) => live && setTabUrl(url));
    return () => {
      live = false;
    };
  }, []);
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
        tabUrl={tabUrl}
        onBack={() => setView({ name: "list" })}
        onEdit={() => setView({ name: "edit", id: entry.id, kind: entry.item_type as Kind })}
        onDeleted={() => {
          reload();
          setView({ name: "list" });
        }}
      />
    );
  }

  if (view.name === "new") {
    return (
      <NewItem
        tabUrl={tabUrl}
        onBack={() => setView({ name: "list" })}
        onPick={(kind, prefillUrl) => setView({ name: "edit", id: null, kind, prefillUrl })}
      />
    );
  }

  if (view.name === "edit" && items) {
    return (
      <Editor
        id={view.id}
        kind={view.kind}
        folders={items.filter((candidate) => candidate.item_type === "folder")}
        prefillUrl={view.prefillUrl}
        prefillPassword={view.prefillPassword}
        tabUrl={tabUrl}
        onBack={() => setView(view.id ? { name: "detail", id: view.id } : { name: "new" })}
        onSaved={(id) => {
          reload();
          setView({ name: "detail", id });
        }}
      />
    );
  }

  return (
    <PopupShell
      header={<BrandHeader>{tab === "vault" ? <VaultActions onNew={() => setView({ name: "new" })} onLock={lock} /> : null}</BrandHeader>}
      footer={<BottomNav active={tab} onSelect={setTab} />}
    >
      {tab === "vault" && items ? <Vault items={items} onOpen={(id) => setView({ name: "detail", id })} /> : null}
      {tab === "generator" ? (
        <Generator onSave={(password) => setView({ name: "edit", id: null, kind: "login", prefillPassword: password, prefillUrl: tabUrl ?? undefined })} />
      ) : null}
      {tab === "settings" ? <Settings status={status} onChange={onChange} /> : null}
    </PopupShell>
  );
}
