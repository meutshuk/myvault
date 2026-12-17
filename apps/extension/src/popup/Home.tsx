import { useState } from "react";

import { BottomNav, BrandHeader, PopupShell, type NavTab } from "../ui";
import type { Status } from "./ipc";

/** The unlocked popup. The screens are added one design at a time. */
export function Home({ status }: { status: Status; onChange: () => void }) {
  const [tab, setTab] = useState<NavTab>("vault");
  return (
    <PopupShell header={<BrandHeader />} footer={<BottomNav active={tab} onSelect={setTab} />}>
      <p className="mv-sub">{status.email}</p>
    </PopupShell>
  );
}
