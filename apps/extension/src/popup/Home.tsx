import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { BottomNav, BrandHeader, Button, ConfirmDialog, PopupShell, ScreenHeader, ToastProvider, useSay, type NavTab } from "../ui";
import { activeTabUrl } from "./activeTab";
import { useItems, useMatches } from "./hooks";
import { send, type Status } from "./ipc";
import { foldersOf } from "./items";
import { Detail } from "./screens/Detail";
import { Editor } from "./screens/Editor";
import { Generator } from "./screens/Generator";
import { Settings } from "./screens/Settings";
import { Trash } from "./screens/Trash";
import { Vault, VaultActions, type Kind, type ListState } from "./screens/Vault";
import { EditorContext, useUnsavedGuard } from "./unsaved";
import { UnsavedDialog } from "./UnsavedDialog";
import { useTrash } from "./useTrash";

/** What covers the chosen tab, if anything. */
type View =
  | { name: "tab" }
  | { name: "item"; id: string }
  | { name: "trash" }
  | { name: "edit"; id: string | null; kind: Kind; prefillUrl?: string; prefillPassword?: string };

type Props = { status: Status; onChange: () => void };

/** The unlocked popup. */
export function Home(props: Props) {
  return (
    <ToastProvider>
      <Screens {...props} />
    </ToastProvider>
  );
}

function Screens({ status, onChange }: Props) {
  const say = useSay();
  const [tab, setTab] = useState<NavTab>("vault");
  const [view, setView] = useState<View>({ name: "tab" });
  const [list, setList] = useState<ListState>({ query: "", folderId: null });
  const [tabUrl, setTabUrl] = useState<string | null>(null);
  const { items, trash, failed, reload } = useItems();
  const matches = useMatches(tabUrl, items);
  const guard = useUnsavedGuard();
  const body = useRef<HTMLElement>(null);
  const scrolled = useRef(0);
  const listShown = view.name === "tab" && tab === "vault";

  // Back at the same place in the list after an item or another tab was open.
  useLayoutEffect(() => {
    if (listShown && body.current) body.current.scrollTop = scrolled.current;
  }, [listShown]);

  const bin = useTrash({
    onChanged: () => void reload(),
    onTrashed: () => setView({ name: "tab" }),
    onUndone: async (id) => {
      await reload();
      openItem(id);
    },
  });

  useEffect(() => {
    let live = true;
    void activeTabUrl().then((url) => live && setTabUrl(url));
    return () => {
      live = false;
    };
  }, []);

  function openItem(id: string) {
    setTab("vault");
    setView({ name: "item", id });
  }

  function newItem(kind: Kind) {
    setView({ name: "edit", id: null, kind, prefillUrl: kind === "login" ? (tabUrl ?? undefined) : undefined });
  }

  async function lock() {
    await send({ type: "lock" }).catch(() => {});
    onChange();
  }

  const footer = (
    <BottomNav
      active={tab}
      onSelect={(next) => {
        setTab(next);
        setView({ name: "tab" });
      }}
    />
  );

  function screen() {
    const entry = view.name === "item" ? items?.find((candidate) => candidate.id === view.id) : undefined;
    if (entry && items) {
      return (
        <Detail
          key={entry.id}
          entry={entry}
          folderName={items.find((candidate) => candidate.id === entry.folder_id)?.name ?? null}
          fillsUrl={matches.some((match) => match.id === entry.id) ? tabUrl : null}
          footer={footer}
          onBack={() => setView({ name: "tab" })}
          onEdit={() => setView({ name: "edit", id: entry.id, kind: entry.item_type as Kind })}
          onTrash={() => void bin.moveToTrash(entry)}
          onChanged={() => void reload()}
        />
      );
    }

    if (view.name === "edit" && items) {
      return (
        <Editor
          id={view.id}
          kind={view.kind}
          folders={foldersOf(items)}
          prefillUrl={view.prefillUrl}
          prefillPassword={view.prefillPassword}
          tabUrl={tabUrl}
          onCancel={() => guard.leave(() => setView(view.id ? { name: "item", id: view.id } : { name: "tab" }))}
          onSaved={async (id, name) => {
            await reload();
            openItem(id);
            say(view.id ? "Changes saved." : `${name} added.`);
          }}
        />
      );
    }

    if (view.name === "trash") {
      return (
        <PopupShell header={<ScreenHeader title="Trash" onBack={() => setView({ name: "tab" })} />} footer={footer}>
          <Trash
            entries={trash}
            onRestore={(item) => void bin.restore(item)}
            onDeleteForever={bin.deleteForever}
            onEmpty={bin.empty}
          />
        </PopupShell>
      );
    }

    return (
      <PopupShell
        key={tab}
        header={<BrandHeader>{tab === "vault" ? <VaultActions onNew={newItem} onLock={lock} /> : null}</BrandHeader>}
        footer={footer}
        bodyRef={body}
        onScroll={(event) => {
          if (tab === "vault") scrolled.current = event.currentTarget.scrollTop;
        }}
        flush={tab === "vault"}
      >
        {tab === "vault" && items ? (
          <Vault
            items={items}
            tabUrl={tabUrl}
            matches={matches}
            list={list}
            onList={(change) => setList((current) => ({ ...current, ...change }))}
            trashed={trash.length}
            onOpen={openItem}
            onNew={newItem}
            onTrash={() => setView({ name: "trash" })}
          />
        ) : null}
        {tab === "vault" && !items && failed ? (
          <div className="mv-empty" role="alert">
            <h2>Couldn’t open the list</h2>
            <p>Your items are safe. Try again in a moment.</p>
            <Button variant="secondary" onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        ) : null}
        {tab === "generator" ? (
          <Generator
            onSave={(password) =>
              setView({ name: "edit", id: null, kind: "login", prefillPassword: password, prefillUrl: tabUrl ?? undefined })
            }
          />
        ) : null}
        {tab === "settings" ? (
          <Settings status={status} trashed={trash.length} onTrash={() => setView({ name: "trash" })} onChange={onChange} />
        ) : null}
      </PopupShell>
    );
  }

  return (
    <EditorContext value={guard.report}>
      {screen()}
      <UnsavedDialog {...guard} />
      {bin.confirmation ? <ConfirmDialog {...bin.confirmation} onClose={bin.closeConfirmation} /> : null}
    </EditorContext>
  );
}
