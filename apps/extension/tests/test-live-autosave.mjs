import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";

const BRAVE_PATH = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const EXTENSION_DIST = "/Users/utshuk/programming/passwordManager/apps/extension/dist";
const USER_DATA_DIR = `/tmp/myvault-test-autosave-cdp-profile-${Date.now()}`;

try {
  fs.rmSync(USER_DATA_DIR, { recursive: true, force: true });
} catch {}

console.log("1. Spawning Brave with extension loaded...");
const brave = spawn(
  BRAVE_PATH,
  [
    "--headless=new",
    "--remote-debugging-port=9223",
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

  console.log("2. Querying Chrome DevTools targets at http://127.0.0.1:9223/json...");
  let targets = [];
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      targets = await fetchJson("http://127.0.0.1:9223/json");
      if (targets.length > 0) break;
    } catch {}
    await sleep(500);
  }

  const swTarget = targets.find((t) => t.type === "service_worker" || t.url?.includes("chrome-extension://"));
  if (!swTarget) {
    console.error("Could not find extension target!");
    cleanup();
    process.exit(1);
  }

  const extId = swTarget.url.split("/")[2];
  console.log("Found extension ID:", extId);

  const popupUrl = `chrome-extension://${extId}/src/popup/index.html`;
  await fetch(`http://127.0.0.1:9223/json/new?${popupUrl}`, { method: "PUT" }).catch(() => {});
  await sleep(1000);

  const updatedTargets = await fetchJson("http://127.0.0.1:9223/json");
  const extensionTarget = updatedTargets.find((t) => t.type === "page" && t.url?.includes(extId)) || updatedTargets[0];

  const swWs = new WebSocket(swTarget.webSocketDebuggerUrl);
  swWs.onopen = () => {
    swWs.send(JSON.stringify({ id: 100, method: "Runtime.enable" }));
  };
  swWs.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.method === "Runtime.consoleAPICalled") {
      console.log("[SW Console]", data.params?.args?.map((a) => a.value ?? a.description).join(" "));
    }
  };

  console.log("3. Connecting to target WebSocket:", extensionTarget.webSocketDebuggerUrl);
  const ws = new WebSocket(extensionTarget.webSocketDebuggerUrl);

  let messageId = 1;
  function sendCdp(method, params = {}) {
    const id = messageId++;
    ws.send(JSON.stringify({ id, method, params }));
    return id;
  }

  async function evaluateAsync(expression) {
    return new Promise((resolve, reject) => {
      const id = sendCdp("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });

      const handler = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id === id) {
          ws.removeEventListener("message", handler);
          if (msg.error) reject(msg.error);
          else resolve(msg.result?.result?.value);
        }
      };
      ws.addEventListener("message", handler);
    });
  }

  ws.onopen = async () => {
    sendCdp("Runtime.enable");
    ws.addEventListener("message", (event) => {
      const data = JSON.parse(event.data);
      if (data.method === "Runtime.consoleAPICalled") {
        console.log("[Browser Console]", data.params?.args?.map((a) => a.value || a.description).join(" "));
      }
    });

    try {
      console.log("4. Unlocking vault in live browser...");
      const email = JSON.stringify(process.env.TEST_EMAIL || "utshuk.dhamala@gmail.com");
      const masterPassword = JSON.stringify(process.env.TEST_PASSWORD || "utshuk1234");
      const serverUrl = JSON.stringify(process.env.TEST_SERVER_URL || "http://127.0.0.1:8000");

      const unlockRes = await evaluateAsync(`
        new Promise((resolve) => {
          chrome.runtime.sendMessage({
            type: "UNLOCK",
            email: ${email},
            masterPassword: ${masterPassword},
            serverUrl: ${serverUrl}
          }, resolve);
        })
      `);

      if (!unlockRes?.ok) {
        throw new Error("Unlock failed: " + JSON.stringify(unlockRes));
      }
      console.log("Vault unlocked successfully!");

      console.log("5. Simulating RECORD_PENDING_LOGIN across navigation...");
      const recordRes = await evaluateAsync(`
        new Promise((resolve) => {
          chrome.runtime.sendMessage({
            type: "RECORD_PENDING_LOGIN",
            username: "nav_user_test",
            password: "superSecretNavPassword123",
            hostname: "example.com",
            origin: "https://example.com",
            url: "https://example.com/login?redirect=%2Fdashboard&token=ephemeral123",
            actionType: "save"
          }, resolve);
        })
      `);
      console.log("Recorded pending login:", recordRes);
      if (!recordRes?.ok) throw new Error("Record pending failed");

      console.log("6. Verifying GET_PENDING_LOGIN retrieves stored pending credentials...");
      const getPendingRes = await evaluateAsync(`
        new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: "GET_PENDING_LOGIN" }, resolve);
        })
      `);
      console.log("Retrieved pending login:", getPendingRes);
      if (!getPendingRes?.ok || getPendingRes?.data?.username !== "nav_user_test") {
        throw new Error("Failed to retrieve pending login across navigation context");
      }

      console.log("7. Saving login from prompt and verifying URL normalization...");
      const saveRes = await evaluateAsync(`
        new Promise((resolve) => {
          chrome.runtime.sendMessage({
            type: "SAVE_LOGIN",
            name: "example.com",
            username: "nav_user_test",
            password: "superSecretNavPassword123",
            url: "https://example.com/login?redirect=%2Fdashboard&token=ephemeral123"
          }, resolve);
        })
      `);
      console.log("Save login response:", saveRes);
      if (!saveRes?.ok) throw new Error("Save login failed");

      // Verify the saved login in the vault has the clean canonical origin
      const savedUrls = saveRes.data?.urls;
      console.log("Saved URLs in item payload:", savedUrls);
      if (!savedUrls || savedUrls[0] !== "https://example.com") {
        throw new Error(`Expected normalized URL https://example.com, but got: ${JSON.stringify(savedUrls)}`);
      }

      console.log("8. Verifying pending login was cleared after save...");
      const getPendingAfterSave = await evaluateAsync(`
        new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: "GET_PENDING_LOGIN" }, resolve);
        })
      `);
      console.log("Pending login after save:", getPendingAfterSave);
      if (getPendingAfterSave?.data !== null && getPendingAfterSave?.data !== undefined) {
        throw new Error("Pending login was not cleared after save!");
      }

      console.log("🎉 SUCCESS! Live autosave persistence and URL normalization verified in real browser!");
      cleanup();
      process.exit(0);
    } catch (err) {
      console.error("❌ Test failed:", err);
      cleanup();
      process.exit(1);
    }
  };

  ws.onerror = (err) => {
    console.error("WebSocket error:", err);
    cleanup();
    process.exit(1);
  };
}

run().catch((err) => {
  console.error(err);
  cleanup();
  process.exit(1);
});
