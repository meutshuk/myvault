import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { TerminalSession } from "../terminal/useSessions";
import { Sidebar } from "./Sidebar";

const counts = { all: 5, favorites: 2, login: 2, note: 1, ssh_host: 1, ssh_key: 1 };

function renderSidebar(overrides: Partial<Parameters<typeof Sidebar>[0]> = {}) {
  const props: Parameters<typeof Sidebar>[0] = {
    counts,
    filter: "all",
    onFilter: vi.fn(),
    sessions: [],
    activeSessionId: null,
    onOpenSession: vi.fn(),
    onReconnect: vi.fn(),
    onDismissSession: vi.fn(),
    sync: {
      status: {
        configured: true,
        server_url: "https://vault.example.com",
        email: "user@example.com",
        device_id: "d1",
        pending_changes: 0,
      },
      lastSyncedAt: null,
      error: null,
      syncing: false,
      syncNow: vi.fn(),
    },
    autoLockSecs: 300,
    settingsActive: false,
    onSettings: vi.fn(),
    onLock: vi.fn(),
    ...overrides,
  };
  render(<Sidebar {...props} />);
  return props;
}

const session = (overrides: Partial<TerminalSession>): TerminalSession => ({
  id: "s1",
  hostId: "h1",
  title: "prod-web-01",
  status: "open",
  startedAt: Date.now() - 14 * 60_000,
  ...overrides,
});

describe("Sidebar", () => {
  it("lists each section with its count and reports a choice", () => {
    const props = renderSidebar();
    expect(screen.getByRole("button", { name: /^all items, 5$/i })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /^ssh keys, 1$/i }));
    expect(props.onFilter).toHaveBeenCalledWith("ssh_key");
  });

  it("makes Favorites a real section", () => {
    const props = renderSidebar();
    const favorites = screen.getByRole("button", { name: /^favorites, 2$/i });
    expect(favorites).toBeEnabled();
    fireEvent.click(favorites);
    expect(props.onFilter).toHaveBeenCalledWith("favorites");
  });

  it("shows credit cards and folders as coming soon", () => {
    renderSidebar();
    expect(screen.getByRole("button", { name: /credit cards, coming soon/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /add folder, coming soon/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^ssh hosts, 1$/i })).toBeEnabled();
  });

  it("collapses and expands the sections under all items", () => {
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: /hide sections/i }));
    expect(screen.queryByRole("button", { name: /^logins, 2$/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /show sections/i }));
    expect(screen.getByRole("button", { name: /^logins, 2$/i })).toBeInTheDocument();
  });

  it("shows open sessions with how long they have run", () => {
    const props = renderSidebar({ sessions: [session({})] });
    expect(screen.getByText("14 min")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /prod-web-01/i }));
    expect(props.onOpenSession).toHaveBeenCalledWith("s1");
    expect(screen.getByText(/ends open sessions/i)).toBeInTheDocument();
  });

  it("offers reconnect and dismiss for a closed session", () => {
    const props = renderSidebar({ sessions: [session({ status: "closed", reason: "timed out" })] });
    expect(screen.getByText("Closed: timed out")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^reconnect$/i }));
    expect(props.onReconnect).toHaveBeenCalledWith("s1");
    fireEvent.click(screen.getByRole("button", { name: /dismiss prod-web-01/i }));
    expect(props.onDismissSession).toHaveBeenCalledWith("s1");
  });

  it("tells the user how long until the vault locks itself", () => {
    const props = renderSidebar({ autoLockSecs: 900 });
    expect(screen.getByText("Locks itself after 15 minutes idle")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /lock now/i }));
    expect(props.onLock).toHaveBeenCalled();
  });

  it("shows when the last sync finished and which server it uses", () => {
    renderSidebar({
      sync: {
        status: {
          configured: true,
          server_url: "https://vault.example.com",
          email: "user@example.com",
          device_id: "d1",
          pending_changes: 0,
        },
        lastSyncedAt: new Date(),
        error: null,
        syncing: false,
        syncNow: vi.fn(),
      },
    });
    expect(screen.getByText("Synced just now")).toBeInTheDocument();
    expect(screen.getByText("vault.example.com")).toBeInTheDocument();
  });

  it("offers a retry when sync fails", () => {
    const syncNow = vi.fn();
    renderSidebar({
      sync: {
        status: {
          configured: true,
          server_url: "https://vault.example.com",
          email: "user@example.com",
          device_id: "d1",
          pending_changes: 1,
        },
        lastSyncedAt: null,
        error: "connection refused",
        syncing: false,
        syncNow,
      },
    });
    expect(screen.getByText(/1 change waiting to sync/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(syncNow).toHaveBeenCalled();
  });
});
