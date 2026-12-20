import { describe, expect, it } from "vitest";

import { canGoBack, initialNav, navReducer, rootOf, settingsRoute, settingsSectionOf, type NavState } from "./navigation";

const detail = { id: "item:1", title: "AWS Root Console" };

describe("navReducer", () => {
  it("starts on the vault tab at its root", () => {
    const state = initialNav();
    expect(state.tab).toBe("vault");
    expect(state.stack).toEqual([rootOf("vault")]);
    expect(canGoBack(state)).toBe(false);
  });

  it("pushes a screen on top of the tab root", () => {
    const state = navReducer(initialNav(), { type: "push", route: detail });
    expect(state.stack).toEqual([rootOf("vault"), detail]);
    expect(canGoBack(state)).toBe(true);
  });

  it("pops one screen at a time", () => {
    let state = navReducer(initialNav(), { type: "push", route: detail });
    state = navReducer(state, { type: "push", route: { id: "edit", title: "Edit" } });
    state = navReducer(state, { type: "back" });
    expect(state.stack).toEqual([rootOf("vault"), detail]);
    state = navReducer(state, { type: "back" });
    expect(state.stack).toEqual([rootOf("vault")]);
  });

  it("goes home from another tab, and stays put on home", () => {
    const settings = navReducer(initialNav(), { type: "select-tab", tab: "settings" });
    expect(canGoBack(settings)).toBe(true);
    const home = navReducer(settings, { type: "back" });
    expect(home).toEqual(initialNav());
    expect(canGoBack(home)).toBe(false);
    expect(navReducer(home, { type: "back" })).toBe(home);
  });

  it("pops screens before leaving a non-home tab", () => {
    let state: NavState = navReducer(initialNav(), { type: "select-tab", tab: "settings" });
    state = navReducer(state, { type: "push", route: { id: "devices", title: "Devices" } });
    state = navReducer(state, { type: "back" });
    expect(state.tab).toBe("settings");
    expect(state.stack).toEqual([rootOf("settings")]);
  });

  it("starts a tab fresh when it is selected, and returns to its root when re-tapped", () => {
    let state = navReducer(initialNav(), { type: "push", route: detail });
    state = navReducer(state, { type: "select-tab", tab: "generator" });
    expect(state).toEqual({ tab: "generator", stack: [rootOf("generator")] });
    state = navReducer(state, { type: "push", route: { id: "x", title: "X" } });
    state = navReducer(state, { type: "select-tab", tab: "generator" });
    expect(state.stack).toEqual([rootOf("generator")]);
  });

  it("replaces everything above the root when showing screens", () => {
    let state = navReducer(initialNav(), { type: "push", route: { id: "new-item", title: "New item" } });
    state = navReducer(state, { type: "push", route: { id: "editor", title: "New login" } });
    state = navReducer(state, { type: "show", routes: [detail] });
    expect(state.stack).toEqual([rootOf("vault"), detail]);
    expect(navReducer(state, { type: "back" }).stack).toEqual([rootOf("vault")]);
  });

  it("round-trips a settings section through its route", () => {
    expect(settingsSectionOf(settingsRoute("account"))).toBe("account");
    expect(settingsRoute("transfer").title).toBe("Import and export");
    expect(settingsSectionOf({ id: "settings:bogus", title: "" })).toBeNull();
    expect(settingsSectionOf(rootOf("settings"))).toBeNull();
  });
});

describe("session routes", () => {
  it("round-trips a session id and is not mistaken for other screens", async () => {
    const { sessionIdOf, sessionRoute, itemIdOf, settingsSectionOf } = await import("./navigation");
    const route = sessionRoute("abc-123", "prod-db");
    expect(route.title).toBe("prod-db");
    expect(sessionIdOf(route)).toBe("abc-123");
    expect(itemIdOf(route)).toBeNull();
    expect(settingsSectionOf(route)).toBeNull();
    expect(sessionIdOf({ id: "item:abc", title: "" })).toBeNull();
  });

  it("starts the SSH tab fresh and back from it goes home", async () => {
    const { initialNav, navReducer, rootOf, sessionRoute } = await import("./navigation");
    let state = navReducer(initialNav(), { type: "select-tab", tab: "ssh" });
    expect(state).toEqual({ tab: "ssh", stack: [rootOf("ssh")] });
    state = navReducer(state, { type: "push", route: sessionRoute("s1", "box") });
    state = navReducer(state, { type: "back" });
    expect(state.stack).toEqual([rootOf("ssh")]);
    state = navReducer(state, { type: "back" });
    expect(state.tab).toBe("vault");
  });
});
