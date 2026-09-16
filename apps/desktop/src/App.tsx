import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./App.css";

type AppInfo = {
  name: string;
  version: string;
};

type IpcState =
  | { status: "checking" }
  | { status: "connected"; info: AppInfo }
  | { status: "error"; message: string };

function App() {
  const [ipc, setIpc] = useState<IpcState>({ status: "checking" });

  useEffect(() => {
    invoke<AppInfo>("app_info")
      .then((info) => setIpc({ status: "connected", info }))
      .catch((error: unknown) => setIpc({ status: "error", message: String(error) }));
  }, []);

  return (
    <main className="container">
      <h1>MyVault</h1>
      <p className="tagline">Self-hosted password manager with an integrated SSH terminal.</p>

      <section className="card">
        <h2>Phase 0 — foundation</h2>
        <p>Scaffold is running. The vault, SSH terminal, and sync server land in the next phases.</p>
        <p className="status" data-testid="ipc-status">
          {ipc.status === "checking" && "Checking Rust core…"}
          {ipc.status === "connected" && `IPC connected — ${ipc.info.name} v${ipc.info.version}`}
          {ipc.status === "error" && `IPC error: ${ipc.message}`}
        </p>
      </section>
    </main>
  );
}

export default App;
