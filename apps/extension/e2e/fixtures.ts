/* eslint-disable react-hooks/rules-of-hooks, no-empty-pattern -- Playwright fixtures: `use` is not a React hook */
import { test as base, chromium, expect, type BrowserContext, type Frame, type Page, type Worker } from "@playwright/test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** Exists in the extension page the callback runs in. */
declare const chrome: { runtime: { sendMessage(message: unknown): Promise<unknown> } };

const fixture = JSON.parse(readFileSync(resolve("../../crates/myvault-wasm/tests/fixtures/native_vault.json"), "utf8")) as {
  password: string;
  auth_key: string;
  kdf_params: unknown;
  wrapped_vault_key: string;
  wrapped_nonce: string;
  items: { id: string; item_type: string; ciphertext: string; nonce: string }[];
};

export const API = "http://127.0.0.1:8765/api/v1";
export const SITE = "http://127.0.0.1:8766";
export const ACCOUNT = { email: "e2e@example.com", password: fixture.password };

/** The account a desktop app would have made: the same keys and ciphertext as the native fixture. */
export async function seedAccount(): Promise<void> {
  const register = await fetch(`${API}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: ACCOUNT.email,
      auth_key: fixture.auth_key,
      kdf_params: fixture.kdf_params,
      wrapped_vault_key: fixture.wrapped_vault_key,
      wrapped_nonce: fixture.wrapped_nonce,
      device_name: "desktop",
    }),
  });
  if (register.status === 409) return; // an earlier run of this file already made it
  if (register.status !== 201) throw new Error(`register failed: ${register.status} ${await register.text()}`);
  const tokens = (await register.json()) as { access_token: string };
  for (const item of fixture.items) {
    const put = await fetch(`${API}/items/${item.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${tokens.access_token}` },
      body: JSON.stringify({ item_type: item.item_type, ciphertext: item.ciphertext, nonce: item.nonce, deleted: false }),
    });
    if (put.status >= 300) throw new Error(`seed ${item.id} failed: ${put.status} ${await put.text()}`);
  }
}

/** Signs in as the same person on another device and returns what is needed to act as it. */
export async function serverLogin(): Promise<{ access: string; devices: { id: string; name: string }[] }> {
  const login = await fetch(`${API}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: ACCOUNT.email, auth_key: fixture.auth_key, device_name: "e2e-admin" }),
  });
  const tokens = (await login.json()) as { access_token: string };
  const list = await fetch(`${API}/devices`, { headers: { authorization: `Bearer ${tokens.access_token}` } });
  return { access: tokens.access_token, devices: (await list.json()) as { id: string; name: string }[] };
}

export type Extension = {
  context: BrowserContext;
  id: string;
  worker: Worker;
  /** The popup page, opened as a tab so it can be driven. */
  popup(): Promise<Page>;
  /** Sends a message to the background the way the popup does. */
  call<T = unknown>(message: unknown): Promise<T>;
  frame(page: Page, name: "inline-menu" | "save-bar"): Frame | undefined;
};

export const test = base.extend<{ ext: Extension }>({
  ext: async ({}, use) => {
    const path = resolve(".output/chrome-mv3");
    const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "myvault-e2e-")), {
      executablePath: process.env.E2E_BROWSER || undefined,
      headless: false,
      args: [`--disable-extensions-except=${path}`, `--load-extension=${path}`],
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const id = new URL(worker.url()).host;
    const popup = async () => {
      const page = await context.newPage();
      await page.goto(`chrome-extension://${id}/popup.html`);
      return page;
    };
    let host: Page | undefined;
    const call = async <T>(message: unknown): Promise<T> => {
      host ??= await popup();
      const reply = (await host.evaluate((m) => chrome.runtime.sendMessage(m), message)) as { ok: boolean; data?: T; error?: string };
      if (!reply.ok) throw new Error(`${JSON.stringify(message)} -> ${reply.error}`);
      return reply.data as T;
    };
    await use({ context, id, worker, popup, call, frame: (page, name) => page.frames().find((f) => f.url().endsWith(`/${name}.html`)) });
    await context.close();
  },
});

export { expect };
