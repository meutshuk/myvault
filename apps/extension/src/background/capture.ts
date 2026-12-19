// "Save this login?" / "Update this password?" after a sign-in form was submitted.
//
// The content script reports what was typed. It is kept here, in memory-only session storage
// (so it survives a redirect and the browser stopping this worker, and is gone when the browser
// closes), and shown only by our own bar frame, which asks for a yes or no. The password never
// goes back to the web page. Every decision is made here from the vault, not by the bar.
import { browser } from "wxt/browser";

import type { VaultIndex } from "./index";
import type { ItemsService } from "./items";
import { anyUrlMatches } from "./match";
import type { BarState, PushedMessage, SiteHints } from "./messages";
import type { VaultSession } from "./session";
import { getSettings, updateSettings } from "./settings";
import { registrableDomain, siteNameFor } from "./siteName";

export type Capture = { origin: string; username: string; password: string; changing: boolean; at: number; hints?: SiteHints; icon?: string };

const LIFETIME_MS = 2 * 60_000;
const key = (tabId: number) => `capture:${tabId}`;

/** The site a setting like "never for this site" applies to. */
export function siteOf(url: string): string {
  return registrableDomain(new URL(url).hostname);
}

type Deps = {
  session: VaultSession;
  items: ItemsService;
  index: VaultIndex;
  deliver?: (tabId: number, frameId: number, message: PushedMessage) => Promise<boolean>;
  now?: () => number;
};

type Decision = { mode: "save" } | { mode: "update"; id: string; name: string; hasIcon: boolean } | { mode: "same" };

export class SavePrompts {
  constructor(private readonly deps: Deps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  async capture(tabId: number, origin: string, input: { username: string; password: string; changing: boolean; hints?: SiteHints; icon?: string }): Promise<boolean> {
    const settings = await getSettings();
    if (!settings.offerToSave || settings.neverSave.includes(siteOf(origin))) return false;
    if (!input.password) return false;
    // A login the generate icon made for this very password has no username yet: this is where the
    // person typed one. It is the same login, so complete it rather than offer a second one.
    if (input.username && this.deps.session.status().state === "unlocked" && (await this.adoptGenerated(origin, input.username, input.password))) return false;
    const capture: Capture = { origin, ...input, at: this.now() };
    await browser.storage.session.set({ [key(tabId)]: capture });
    return true;
  }

  /** Gives the username to a login of this site that holds exactly this password and has none. */
  private async adoptGenerated(origin: string, username: string, password: string): Promise<boolean> {
    const { items } = this.deps;
    const mode = (await getSettings()).matchMode;
    for (const entry of items.list()) {
      if (entry.item_type !== "login" || (entry.username ?? "") !== "" || !anyUrlMatches(entry.urls, origin, mode)) continue;
      if ((await items.view(entry.id)).password !== password) continue;
      await items.update(entry.id, { username });
      return true;
    }
    return false;
  }

  private async get(tabId: number): Promise<Capture | null> {
    const capture = (await browser.storage.session.get(key(tabId)))[key(tabId)] as Capture | undefined;
    if (!capture || this.now() - capture.at > LIFETIME_MS) return null;
    return capture;
  }

  async clear(tabId: number): Promise<void> {
    await browser.storage.session.remove(key(tabId));
  }

  /** Whether the top frame of this tab should show the bar now: there is a fresh capture for the same site. */
  async pendingFor(tabId: number, pageUrl: string): Promise<boolean> {
    const capture = await this.get(tabId);
    if (!capture) return false;
    try {
      if (siteOf(capture.origin) !== siteOf(pageUrl)) return false;
    } catch {
      return false;
    }
    // Already in the vault: there is nothing to ask, so do not even show the bar.
    if (this.deps.session.status().state === "unlocked" && (await this.decide(capture)).mode === "same") {
      await this.clear(tabId);
      return false;
    }
    return true;
  }

  /** What to do with the capture, from what the vault already holds. */
  private async decide(capture: Capture): Promise<Decision> {
    const { items } = this.deps;
    const mode = (await getSettings()).matchMode;
    const logins = items.list().filter((entry) => entry.item_type === "login" && anyUrlMatches(entry.urls, capture.origin, mode));
    const wanted = capture.username.trim().toLowerCase();
    // A change-password form often has no username: if one login fits the site, it is that one.
    const candidates = wanted ? logins.filter((entry) => (entry.username ?? "").toLowerCase() === wanted) : capture.changing && logins.length === 1 ? logins : [];
    for (const entry of candidates) {
      const item = await items.view(entry.id);
      if (item.password === capture.password) return { mode: "same" };
    }
    const first = candidates[0];
    if (first) return { mode: "update", id: first.id, name: first.name, hasIcon: Boolean(first.icon) };
    // The password step of a two-step sign-in has no username, and a login saved by the generate icon
    // may have none yet: the same password on the same site is then the same login, not a new one.
    for (const entry of logins) {
      if (wanted && (entry.username ?? "") !== "") continue;
      if ((await items.view(entry.id)).password === capture.password) return { mode: "same" };
    }
    return { mode: "save" };
  }

  async state(tabId: number): Promise<BarState | null> {
    const capture = await this.get(tabId);
    if (!capture) return null;
    const host = new URL(capture.origin).hostname;
    const icon = capture.icon;
    if (this.deps.session.status().state !== "unlocked") return { mode: "locked", host, username: capture.username, icon };
    const decision = await this.decide(capture);
    if (decision.mode === "same") {
      await this.clear(tabId);
      return null;
    }
    return decision.mode === "update"
      ? { mode: "update", host, username: capture.username, name: decision.name, icon }
      : { mode: "save", host, username: capture.username, icon };
  }

  async save(tabId: number): Promise<boolean> {
    const capture = await this.get(tabId);
    if (!capture) return false;
    const decision = await this.decide(capture);
    if (decision.mode === "update") {
      // An older login gets the site's picture the first time its password is updated here;
      // one that already has a picture keeps it.
      await this.deps.items.update(decision.id, { password: capture.password, ...(capture.icon && !decision.hasIcon ? { icon: capture.icon } : {}) });
    } else if (decision.mode === "save") {
      await this.deps.items.create({
        type: "login",
        name: siteNameFor(capture.origin, capture.hints),
        username: capture.username,
        password: capture.password,
        urls: [capture.origin],
        notes: "",
        totp: "",
        folder_id: null,
        ...(capture.icon ? { icon: capture.icon } : {}),
      });
    }
    await this.clear(tabId);
    return true;
  }

  async never(tabId: number): Promise<void> {
    const capture = await this.get(tabId);
    if (capture) {
      const settings = await getSettings();
      await updateSettings({ neverSave: [...settings.neverSave, siteOf(capture.origin)] });
    }
    await this.clear(tabId);
  }
}
