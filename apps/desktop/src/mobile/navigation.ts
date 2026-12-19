import { useCallback, useReducer } from "react";

/** The bottom tabs. The SSH tab joins them in Phase 8. */
export type Tab = "vault" | "generator" | "settings";

export const TABS: readonly Tab[] = ["vault", "generator", "settings"];

export const TAB_TITLES: Record<Tab, string> = {
  vault: "Vault",
  generator: "Generator",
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
  | { type: "back" };

const ITEM_PREFIX = "item:";

/** The screen for one vault item, opened from the list. */
export function itemRoute(id: string, title: string): Route {
  return { id: `${ITEM_PREFIX}${id}`, title };
}

/** The item a route shows, or null for any other screen. */
export function itemIdOf(route: Route): string | null {
  return route.id.startsWith(ITEM_PREFIX) ? route.id.slice(ITEM_PREFIX.length) : null;
}

export function rootOf(tab: Tab): Route {
  return { id: `${tab}-root`, title: TAB_TITLES[tab] };
}

export function initialNav(): NavState {
  return { tab: "vault", stack: [rootOf("vault")] };
}

/** True when a back press has somewhere to go inside the app. */
export function canGoBack(state: NavState): boolean {
  return state.stack.length > 1 || state.tab !== "vault";
}

export function navReducer(state: NavState, action: NavAction): NavState {
  switch (action.type) {
    case "select-tab":
      // Tapping the tab you are on returns to its root.
      return { tab: action.tab, stack: [rootOf(action.tab)] };
    case "push":
      return { ...state, stack: [...state.stack, action.route] };
    case "back":
      if (state.stack.length > 1) return { ...state, stack: state.stack.slice(0, -1) };
      // Android convention: back from another tab goes home, and back from home leaves.
      if (state.tab !== "vault") return initialNav();
      return state;
  }
}

export function useMobileNav() {
  const [state, dispatch] = useReducer(navReducer, undefined, initialNav);
  const selectTab = useCallback((tab: Tab) => dispatch({ type: "select-tab", tab }), []);
  const push = useCallback((route: Route) => dispatch({ type: "push", route }), []);
  const back = useCallback(() => dispatch({ type: "back" }), []);
  return { state, selectTab, push, back };
}
