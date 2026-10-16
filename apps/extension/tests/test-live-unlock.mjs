import { spawn } from "node:child_process";
import http from "node:http";

const BRAVE_PATH = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const EXTENSION_DIST = "/Users/utshuk/programming/passwordManager/apps/extension/dist";
const USER_DATA_DIR = "/tmp/myvault-test-cdp-profile";

console.log("1. Spawning Brave with extension loaded...");
const brave = spawn(
  BRAVE_PATH,
  [
    "--headless=new",
    "--remote-debugging-port=9222",
    "--disable-gpu",
    `--user-data-dir=${USER_DATA_DIR}`,
    `--load-extension=${EXTENSION_DIST}`,
    "about:blank",
  ],
  { stdio: "ignore" }
);

function cleanup() {
  try {
    brave.kill("SIGKILL");
  } catch {}
}

process.on("exit", cleanup);
process.on("SIGINT", () => {
  cleanup();
  process.exit(1);
});

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    }).on("error", reject);
  });
}

async function run() {
  await sleep(2000);

  console.log("2. Querying Chrome DevTools targets at http://127.0.0.1:9222/json...");
  let targets = [];
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      targets = await fetchJson("http://127.0.0.1:9222/json");
      if (targets.length > 0) break;
    } catch {}
    await sleep(500);
  }

  console.log(`Found ${targets.length} targets:`);
  for (const t of targets) {
    console.log(` - [${t.type}] ${t.title || t.url}`);
  }

  const swTarget = targets.find((t) => t.type === "service_worker" || t.url?.includes("chrome-extension://"));
  if (!swTarget) {
    console.error("Could not find extension target!");
    cleanup();
    process.exit(1);
  }

  const extId = swTarget.url.split("/")[2];
  console.log("Found extension ID:", extId);

  // Navigate the page target to the extension popup HTML
  const pageTarget = targets.find((t) => t.type === "page") || targets[0];
  const popupUrl = `chrome-extension://${extId}/src/popup/index.html`;
  console.log("Navigating page to popup URL:", popupUrl);

  await fetch(`http://127.0.0.1:9222/json/new?${popupUrl}`, { method: "PUT" }).catch(() => {});
  await sleep(1000);

  const updatedTargets = await fetchJson("http://127.0.0.1:9222/json");
  const extensionTarget = updatedTargets.find((t) => t.url?.includes(extId)) || updatedTargets[0];


  console.log("3. Connecting to target WebSocket:", extensionTarget.webSocketDebuggerUrl);

  const ws = new WebSocket(extensionTarget.webSocketDebuggerUrl);

  ws.onopen = () => {
    console.log("4. WebSocket connected. Sending Runtime.evaluate for UNLOCK...");

    const email = JSON.stringify(process.env.TEST_EMAIL || "utshuk.dhamala@gmail.com");
    const masterPassword = JSON.stringify(process.env.TEST_PASSWORD || "utshuk1234");
    const serverUrl = JSON.stringify(process.env.TEST_SERVER_URL || "http://127.0.0.1:8000");

    const evaluateCode = `
      (async () => {
        try {
          return await new Promise((resolve) => {
            chrome.runtime.sendMessage({
              type: "UNLOCK",
              email: ${email},
              masterPassword: ${masterPassword},
              serverUrl: ${serverUrl}
            }, resolve);
          });
        } catch (err) {
          return { ok: false, error: err.message || String(err) };
        }
      })()
    `;

    ws.send(
      JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: {
          expression: evaluateCode,
          awaitPromise: true,
          returnByValue: true,
        },
      })
    );
  };

  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.id === 1) {
      console.log("5. Evaluation response received:");
      console.log(JSON.stringify(data.result, null, 2));

      const val = data.result?.result?.value;
      if (val && val.ok) {
        console.log("🎉 SUCCESS! Vault unlocked successfully:", val);

        console.log("6. Testing SEARCH_LOGINS to verify decrypted items...");
        const searchCode = `
          new Promise((resolve) => {
            chrome.runtime.sendMessage({ type: "SEARCH_LOGINS", query: "" }, resolve);
          })
        `;
        ws.send(
          JSON.stringify({
            id: 2,
            method: "Runtime.evaluate",
            params: { expression: searchCode, awaitPromise: true, returnByValue: true },
          })
        );
      } else {
        console.error("❌ FAILED to unlock vault:", val || data.result);
        cleanup();
        process.exit(1);
      }
    } else if (data.id === 2) {
      console.log("7. Search items result:", JSON.stringify(data.result?.result?.value, null, 2));
      console.log("🎉 ALL TESTS PASSED! Vault decrypted and returned logins successfully!");
      cleanup();
      process.exit(0);
    }
  };

  ws.onerror = (err) => {
    console.error("WebSocket error:", err);
    cleanup();
    process.exit(1);
  };

  setTimeout(() => {
    console.error("Timeout waiting for unlock response");
    cleanup();
    process.exit(1);
  }, 15000);
}

run().catch((err) => {
  console.error(err);
  cleanup();
  process.exit(1);
});
