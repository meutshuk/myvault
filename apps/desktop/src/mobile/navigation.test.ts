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
