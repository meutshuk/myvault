import { useState } from "react";

import { BottomNav, BrandHeader, PopupShell, type NavTab } from "../ui";
import { useItems } from "./hooks";
import { send, type Status } from "./ipc";
import { Vault, VaultActions } from "./screens/Vault";

/** The unlocked popup. Each screen is added with its design. */
export function Home({ onChange }: { status: Status; onChange: () => void }) {
  const [tab, setTab] = useState<NavTab>("vault");
  const [, setSelected] = useState<string | null>(null);
  const { items } = useItems();

  async function lock() {
    await send({ type: "lock" }).catch(() => {});
    onChange();
  }

  return (
    <PopupShell
      header={<BrandHeader>{tab === "vault" ? <VaultActions onNew={() => {}} onLock={lock} /> : null}</BrandHeader>}
      footer={<BottomNav active={tab} onSelect={setTab} />}
    >
      {tab === "vault" ? items === null ? null : <Vault items={items} onOpen={setSelected} /> : null}
    </PopupShell>
  );
}
