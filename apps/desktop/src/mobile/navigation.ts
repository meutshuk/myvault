import { useCallback, useReducer } from "react";

/** The bottom tabs. Home is where the app opens and where back leads. */
export type Tab = "home" | "vault" | "generator" | "ssh" | "settings";

export const TABS: readonly Tab[] = ["home", "vault", "generator", "ssh", "settings"];

export const TAB_TITLES: Record<Tab, string> = {
  home: "Home",
  vault: "Vault",
  generator: "Generator",
  ssh: "SSH",
  settings: "Settings",
};

/** A screen on the stack. `id` says what to draw; `title` goes in the app bar. */
export type Route = { id: string; title: string };

/**
 * One tab is showing, with the screens opened on top of its root. `stack[0]` is always
 * the tab's root, so the stack is never empty. Switching tabs starts that tab fresh.
 */
export type NavState = { tab: Tab; stack: Route[] };

export type NavAction =
  | { type: "select-tab"; tab: Tab }
  | { type: "push"; route: Route }
  | { type: "back" }
  /** Closes one screen, and does nothing when it is no longer in front. */
  | { type: "close"; id: string }
  | { type: "show"; routes: Route[]; tab?: Tab };

const ITEM_PREFIX = "item:";

/** The screen for one vault item. */
export function itemRoute(id: string, title: string): Route {
  return { id: `${ITEM_PREFIX}${id}`, title };
}

/** The item a route shows, or null for any other screen. */
export function itemIdOf(route: Route): string | null {
  return route.id.startsWith(ITEM_PREFIX) ? route.id.slice(ITEM_PREFIX.length) : null;
}

const SESSION_PREFIX = "session:";

/** The terminal for one SSH session, opened from the SSH tab. */
export function sessionRoute(id: string, title: string): Route {
  return { id: `${SESSION_PREFIX}${id}`, title };
}

/** The session a route shows, or null for any other screen. */
export function sessionIdOf(route: Route): string | null {
  return route.id.startsWith(SESSION_PREFIX) ? route.id.slice(SESSION_PREFIX.length) : null;
}

export type SettingsSection = "security" | "account" | "transfer";

const SETTINGS_PREFIX = "settings:";

const SETTINGS_TITLES: Record<SettingsSection, string> = {
  security: "Security",
  account: "Account and devices",
  transfer: "Import and export",
};

/** One of the settings sections, opened from the settings list. */
export function settingsRoute(section: SettingsSection): Route {
  return { id: `${SETTINGS_PREFIX}${section}`, title: SETTINGS_TITLES[section] };
}

/** The settings section a route shows, or null for any other screen. */
export function settingsSectionOf(route: Route): SettingsSection | null {
  if (!route.id.startsWith(SETTINGS_PREFIX)) return null;
  const key = route.id.slice(SETTINGS_PREFIX.length);
  return key === "security" || key === "account" || key === "transfer" ? key : null;
}

/** An editor for a new item or an existing one; what it edits is held by the shell. */
export const EDITOR_ROUTE: Route = { id: "editor", title: "Editor" };

/** What the password check found, opened from Home. */
export const SECURITY_ROUTE: Route = { id: "security", title: "Security" };

/** Deleted items, opened from Home. */
export const TRASH_ROUTE: Route = { id: "trash", title: "Trash" };

export function rootOf(tab: Tab): Route {
  return { id: `${tab}-root`, title: TAB_TITLES[tab] };
}

export function initialNav(): NavState {
  return { tab: "home", stack: [rootOf("home")] };
}

/** True when a back press has somewhere to go inside the app. */
export function canGoBack(state: NavState): boolean {
  return state.stack.length > 1 || state.tab !== "home";
}

export function navReducer(state: NavState, action: NavAction): NavState {
  switch (action.type) {
    case "select-tab":
      // Tapping the tab you are on returns to its root.
      return { tab: action.tab, stack: [rootOf(action.tab)] };
    case "push":
      return { ...state, stack: [...state.stack, action.route] };
    case "show": {
      // Replaces everything above a tab's root, such as after saving a new item.
      const tab = action.tab ?? state.tab;
      return { tab, stack: [rootOf(tab), ...action.routes] };
    }
    case "close":
      return state.stack[state.stack.length - 1].id === action.id ? navReducer(state, { type: "back" }) : state;
    case "back":
      if (state.stack.length > 1) return { ...state, stack: state.stack.slice(0, -1) };
      // Android convention: back from another tab goes home, and back from home leaves.
      if (state.tab !== "home") return initialNav();
      return state;
  }
}

export function useMobileNav() {
  const [state, dispatch] = useReducer(navReducer, undefined, initialNav);
  const selectTab = useCallback((tab: Tab) => dispatch({ type: "select-tab", tab }), []);
  const push = useCallback((route: Route) => dispatch({ type: "push", route }), []);
  const back = useCallback(() => dispatch({ type: "back" }), []);
  const close = useCallback((route: Route) => dispatch({ type: "close", id: route.id }), []);
  const show = useCallback((routes: Route[], tab?: Tab) => dispatch({ type: "show", routes, tab }), []);
  return { state, selectTab, push, back, close, show };
}
