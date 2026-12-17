import { useState } from "react";

import { BottomNav, BrandHeader, PopupShell, type NavTab } from "../../ui";

export function App() {
  const [tab, setTab] = useState<NavTab>("vault");
  return (
    <PopupShell header={<BrandHeader />} footer={<BottomNav active={tab} onSelect={setTab} />}>
      <p>MyVault</p>
    </PopupShell>
  );
}
