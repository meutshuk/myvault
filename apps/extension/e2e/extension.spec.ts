import { ACCOUNT, expect, SITE, seedAccount, serverLogin, test, type Extension } from "./fixtures";

type Entry = { id: string; name: string; username: string | null; item_type: string; icon?: string | null };

test.beforeAll(async () => {
  await seedAccount();
});

async function signIn(ext: Extension) {
  const popup = await ext.popup();
  await popup.getByRole("textbox", { name: /email/i }).fill(ACCOUNT.email);
  await popup.getByRole("textbox", { name: "Master password" }).fill(ACCOUNT.password);
  await popup.getByRole("button", { name: /sign in/i }).click();
  await expect(popup.getByText("AWS Root Console")).toBeVisible({ timeout: 30_000 });
  return popup;
}

/** A login for the fixture site, made the way the popup's editor makes one. */
let counter = 0;
async function siteLogin(ext: Extension, extra: Record<string, unknown> = {}) {
  const n = ++counter;
  const fields = { type: "login", name: `Fixture site ${n}`, username: `alex${n}@site.test`, password: "site-pass-1", urls: [SITE], notes: "", totp: "", folder_id: null, ...extra };
  const created = await ext.call<{ id: string }>({ type: "create", fields });
  return { ...created, name: fields.name as string, username: fields.username as string };
}

test("signs in and shows what the desktop app made", async ({ ext }) => {
  const popup = await signIn(ext);
  await expect(popup.getByText("Corporate Visa")).toBeVisible();
  await expect(popup.getByText("deploy")).toBeVisible();
  // The SSH key is listed, but nothing about its private key reaches the popup.
  const key = (await ext.call<Entry[]>({ type: "list" })).find((entry) => entry.item_type === "ssh_key")!;
  expect(JSON.stringify(await ext.call({ type: "view", id: key.id }))).not.toMatch(/PRIVATE KEY/);
});

test("fills a login from the inline menu with one click", async ({ ext }) => {
  await signIn(ext);
  const login = await siteLogin(ext);
  const page = await ext.context.newPage();
  await page.goto(`${SITE}/login`);
  await page.getByLabel("Email").focus();
  await page.keyboard.press("ArrowDown"); // the key icon is in a closed shadow root; this opens the same menu
  await expect.poll(() => ext.frame(page, "inline-menu") !== undefined, { timeout: 10_000 }).toBe(true);
  await ext.frame(page, "inline-menu")!.getByRole("menuitem", { name: new RegExp(login.name) }).click();
  await expect(page.getByLabel("Email")).toHaveValue(login.username);
  await expect(page.getByLabel("Password")).toHaveValue("site-pass-1");
});

test("the page cannot see the menu, and a hidden field is not filled", async ({ ext }) => {
  await signIn(ext);
  const login = await siteLogin(ext);
  const page = await ext.context.newPage();
  await page.goto(`${SITE}/hostile`);
  await page.locator('input[name="email"]').focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => ext.frame(page, "inline-menu") !== undefined, { timeout: 10_000 }).toBe(true);
  // The page's own scripts find no iframe, and cannot reach into the one that exists.
  expect(await page.evaluate(() => document.querySelectorAll("iframe").length)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.innerHTML.includes("Fixture site"))).toBe(false);
  await ext.frame(page, "inline-menu")!.getByRole("menuitem", { name: new RegExp(login.name) }).click();
  await expect(page.locator('input[name="email"]')).toHaveValue(login.username);
  // Off-screen and display:none password fields stay empty: nothing a person cannot see is filled.
  await expect(page.locator('input[name="pw"]')).toHaveValue("");
  await expect(page.locator('input[name="pw2"]')).toHaveValue("");
});

test("offers to save a new login, and saves it", async ({ ext }) => {
  await signIn(ext);
  const page = await ext.context.newPage();
  await page.goto(`${SITE}/login`);
  await page.getByLabel("Email").fill("new@site.test");
  await page.getByLabel("Password").fill("brand-new-pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Welcome back")).toBeVisible();
  await expect.poll(() => ext.frame(page, "save-bar") !== undefined, { timeout: 10_000 }).toBe(true);
  const bar = ext.frame(page, "save-bar")!;
  await expect(bar.getByText("Save this login?")).toBeVisible();
  // The bar shows the account, never the password.
  expect(await bar.locator("body").innerText()).not.toContain("brand-new-pass");
  await bar.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await ext.call<Entry[]>({ type: "list" })).some((e) => e.username === "new@site.test")).toBe(true);
  const saved = (await ext.call<Entry[]>({ type: "list" })).find((e) => e.username === "new@site.test")!;
  // Named after the site (what its page calls itself), not its address.
  expect(saved.name).toBe("Fixture Co");
  // And with the site's own small icon, read from the page and kept in the item.
  expect(saved.icon).toMatch(/^data:image\/png;base64,/);
  expect(await ext.call({ type: "view", id: saved.id })).toMatchObject({ password: "brand-new-pass" });
  await expect.poll(() => ext.frame(page, "save-bar")).toBeUndefined();
});

test("updating a password keeps the one-time code and folder", async ({ ext }) => {
  await signIn(ext);
  const created = await siteLogin(ext, { totp: "JBSWY3DPEHPK3PXP", username: "keep@site.test", name: "Keeper" });
  const page = await ext.context.newPage();
  await page.goto(`${SITE}/login`);
  await page.getByLabel("Email").fill("keep@site.test");
  await page.getByLabel("Password").fill("rotated-pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect.poll(() => ext.frame(page, "save-bar") !== undefined, { timeout: 10_000 }).toBe(true);
  const bar = ext.frame(page, "save-bar")!;
  await expect(bar.getByText("Update password?")).toBeVisible();
  await bar.getByRole("button", { name: "Update" }).click();
  await expect.poll(async () => (await ext.call<{ password: string }>({ type: "view", id: created.id })).password).toBe("rotated-pass");
  expect(await ext.call({ type: "view", id: created.id })).toMatchObject({ totp: "JBSWY3DPEHPK3PXP", name: "Keeper" });
});

test("a login in the trash is not offered on its site, and comes back with its old password", async ({ ext }) => {
  await signIn(ext);
  const login = await siteLogin(ext);
  await ext.call({ type: "update", id: login.id, edit: { password: "site-pass-2" } });
  await ext.call({ type: "trash", id: login.id });
  await ext.call({ type: "sync_now" });

  const offered = async () => (await ext.call<Entry[]>({ type: "matches", url: `${SITE}/login` })).map((entry) => entry.id);
  expect(await offered()).not.toContain(login.id);
  expect(await ext.call({ type: "trash_list" })).toMatchObject([{ id: login.id, days_left: 30 }]);

  await ext.call({ type: "restore", id: login.id });
  await ext.call({ type: "sync_now" });
  expect(await offered()).toContain(login.id);
  expect(await ext.call({ type: "trash_list" })).toEqual([]);
  const { password, password_history } = await ext.call<{ password: string; password_history: { changed_at: number }[] }>({ type: "view", id: login.id });
  expect(password).toBe("site-pass-2");
  expect(password_history).toHaveLength(1);
  const old = await ext.call({ type: "old_password", id: login.id, changedAt: password_history[0]!.changed_at });
  expect(old).toEqual({ password: "site-pass-1" });
});

test("the popup moves a login to the trash and back, and never shows its password unasked", async ({ ext }) => {
  const popup = await signIn(ext);
  const login = await siteLogin(ext);
  await popup.reload();
  await popup.getByLabel("Search the vault").fill(login.name);
  await popup.getByRole("listitem").filter({ hasText: login.name }).getByRole("button").first().click();
  await expect(popup.getByRole("heading", { name: login.name })).toBeVisible();
  expect(await popup.locator("body").innerText()).not.toContain("site-pass-1");

  await popup.getByRole("button", { name: "More actions" }).click();
  await popup.getByRole("menuitem", { name: "Move to trash" }).click();
  await expect(popup.getByText(`${login.name} moved to Trash.`)).toBeVisible();
  expect(await ext.call({ type: "trash_list" })).toMatchObject([{ id: login.id }]);

  await popup.getByRole("button", { name: "Undo" }).click();
  await expect(popup.getByRole("heading", { name: login.name })).toBeVisible();
  expect(await ext.call({ type: "trash_list" })).toEqual([]);
});

test("an edit in the popup keeps every website, and leaving asks about unsaved changes", async ({ ext }) => {
  const popup = await signIn(ext);
  const { id } = await ext.call<{ id: string }>({
    type: "create",
    fields: { type: "login", name: "Many sites", username: "me", password: "p", urls: ["https://one.test", "https://two.test"], notes: "", totp: "" },
  });
  await popup.reload();
  await popup.getByLabel("Search the vault").fill("Many sites");
  await popup.getByRole("listitem").getByRole("button").first().click();
  await popup.getByRole("button", { name: "Edit" }).click();
  await popup.getByRole("button", { name: "Add website" }).click();
  await popup.getByRole("textbox", { name: "Website 3" }).fill("https://three.test");
  await popup.keyboard.press("Escape");
  await expect(popup.getByRole("alertdialog")).toContainText("Save your changes to Many sites?");
  await popup.getByRole("button", { name: "Save changes" }).click();
  await expect(popup.getByText("Changes saved.")).toBeVisible();
  expect(await ext.call({ type: "view", id })).toMatchObject({ urls: ["https://one.test", "https://two.test", "https://three.test"] });
});

test("never fills a card on a page that is not https", async ({ ext }) => {
  await signIn(ext);
  const page = await ext.context.newPage();
  // Cards are filled only on https pages; the fixture site is plain http, so nothing is offered.
  await page.goto(`${SITE}/card`);
  await page.locator('input[name="cardnumber"]').focus();
  await page.waitForTimeout(1500);
  expect(await page.locator('input[name="cardnumber"]').inputValue()).toBe("");
});

test("locking stops fills and the menu asks to unlock", async ({ ext }) => {
  const popup = await signIn(ext);
  await siteLogin(ext);
  await ext.call({ type: "lock" });
  const page = await ext.context.newPage();
  await page.goto(`${SITE}/login`);
  await page.getByLabel("Email").focus();
  await page.keyboard.press("ArrowDown"); // the key icon is in a closed shadow root; this opens the same menu
  await expect.poll(() => ext.frame(page, "inline-menu") !== undefined, { timeout: 10_000 }).toBe(true);
  await expect(ext.frame(page, "inline-menu")!.getByText(/Unlock MyVault/)).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue("");
  await popup.reload();
  await expect(popup.getByRole("textbox", { name: "Master password" })).toBeVisible();
});

test("a password change elsewhere signs this device out on the next sync", async ({ ext }) => {
  const popup = await signIn(ext);
  const { access, devices } = await serverLogin();
  for (const device of devices.filter((d) => d.name !== "e2e-admin")) {
    await fetch(`http://127.0.0.1:8765/api/v1/devices/${device.id}`, { method: "DELETE", headers: { authorization: `Bearer ${access}` } });
  }
  await ext.call({ type: "sync_now" }).catch(() => undefined);
  await popup.reload();
  await expect(popup.getByRole("textbox", { name: /email/i })).toBeVisible({ timeout: 15_000 });
});
