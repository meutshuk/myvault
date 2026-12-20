import { defineConfig } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const API_PORT = 8765;
export const SITE_PORT = 8766;
const db = join(tmpdir(), `myvault-e2e-${process.pid}.db`);

// The extension must be built first with WXT_MYVAULT_SYNC_URL=http://127.0.0.1:8765
// (the test:e2e script does that).
export default defineConfig({
  testDir: "e2e",
  testMatch: /.*\.spec\.ts/,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  reporter: [["list"]],
  webServer: [
    {
      command: `uv run --project ../server python e2e/run_server.py ${db} ${API_PORT}`,
      url: `http://127.0.0.1:${API_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { PYTHONPATH: "../server" },
    },
    {
      command: `node e2e/site.mjs ${SITE_PORT}`,
      url: `http://127.0.0.1:${SITE_PORT}/login`,
      reuseExistingServer: false,
    },
  ],
});
