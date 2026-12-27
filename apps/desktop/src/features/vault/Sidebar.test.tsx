import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { TerminalSession } from "../terminal/useSessions";
import { Sidebar } from "./Sidebar";

const counts = { all: 6, favorites: 2, login: 2, card: 1, note: 1, ssh_host: 1, ssh_key: 1 };

function renderSidebar(overrides: Partial<Parameters<typeof Sidebar>[0]> = {}) {
  const props: Parameters<typeof Sidebar>[0] = {
    homeActive: false,
    onHome: vi.fn(),
    atRisk: 0,
    securityActive: false,
    onSecurity: vi.fn(),
    trashCount: 0,
    trashActive: false,
    onTrash: vi.fn(),
    counts,
    filter: "all",
    onFilter: vi.fn(),
    folders: [],
    folderCounts: {},
    activeFolderId: null,
    onFolder: vi.fn(),
    onCreateFolder: vi.fn().mockResolvedValue(undefined),
    onManageFolders: vi.fn(),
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
        pending_uploads: 0,
      },
      lastSyncedAt: null,
      error: null,
      syncing: false,
      attachmentsBlocked: 0,
      attachmentsMissing: 0,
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
    expect(screen.getByRole("button", { name: /^all items, 6$/i })).toHaveAttribute("aria-pressed", "true");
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

  it("counts credit cards and filters by them", () => {
    const props = renderSidebar();
    const cards = screen.getByRole("button", { name: /^credit cards, 1$/i });
    expect(cards).toBeEnabled();
    fireEvent.click(cards);
    expect(props.onFilter).toHaveBeenCalledWith("card");
    expect(screen.getByRole("button", { name: /^ssh hosts, 1$/i })).toBeEnabled();
  });

  it("opens Home and Trash, and marks the one that is showing", () => {
    const props = renderSidebar({ filter: null, homeActive: true, trashCount: 3 });
    const home = screen.getByRole("button", { name: "Home" });
    const trash = screen.getByRole("button", { name: "Trash, 3" });
    expect(home).toHaveAttribute("aria-current", "page");
    expect(trash).not.toHaveAttribute("aria-current");
    fireEvent.click(home);
    fireEvent.click(trash);
    expect(props.onHome).toHaveBeenCalledTimes(1);
    expect(props.onTrash).toHaveBeenCalledTimes(1);
  });

  it("lists folders with their counts and reports a choice", () => {
    const props = renderSidebar({
      folders: [
        { id: "f1", name: "Work" },
        { id: "f2", name: "Home" },
      ],
      folderCounts: { f1: 3 },
      activeFolderId: "f1",
      filter: null,
    });
    const work = screen.getByRole("button", { name: "Work, 3" });
    expect(work).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Home, 0" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "Home, 0" }));
    expect(props.onFolder).toHaveBeenCalledWith("f2");
  });

  it("says there are no folders and has nothing to manage", () => {
    renderSidebar();
    expect(screen.getByText(/no folders yet/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manage folders" })).toBeDisabled();
  });

  it("adds a folder from the inline form", async () => {
    const props = renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Add folder" }));
    const input = screen.getByLabelText("Folder name");
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();

    fireEvent.change(input, { target: { value: "  Work " } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await vi.waitFor(() => expect(props.onCreateFolder).toHaveBeenCalledWith("Work"));
    await vi.waitFor(() => expect(screen.queryByLabelText("Folder name")).not.toBeInTheDocument());
  });

  it("keeps the form open and shows the error when a folder cannot be added", async () => {
    renderSidebar({ onCreateFolder: vi.fn().mockRejectedValue("vault is locked") });
    fireEvent.click(screen.getByRole("button", { name: "Add folder" }));
    fireEvent.change(screen.getByLabelText("Folder name"), { target: { value: "Work" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/vault is locked/i);
    expect(screen.getByLabelText("Folder name")).toHaveValue("Work");
  });

  it("closes the folder form on Escape without adding anything", () => {
    const props = renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Add folder" }));
    fireEvent.keyDown(screen.getByLabelText("Folder name"), { key: "Escape" });
    expect(screen.queryByLabelText("Folder name")).not.toBeInTheDocument();
    expect(props.onCreateFolder).not.toHaveBeenCalled();
  });

  it("opens the folder manager", () => {
    const props = renderSidebar({ folders: [{ id: "f1", name: "Work" }] });
    fireEvent.click(screen.getByRole("button", { name: "Manage folders" }));
    expect(props.onManageFolders).toHaveBeenCalled();
  });

  it("shows open sessions with how long they have run", () => {
    const props = renderSidebar({ sessions: [session({})] });
    expect(screen.getByText("14 min")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /prod-web-01/i }));
    expect(props.onOpenSession).toHaveBeenCalledWith("s1");
    expect(screen.getByRole("button", { name: /lock now/i })).toHaveAttribute(
      "title",
      "Locks itself after 5 minutes idle and ends open sessions",
    );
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
    const lock = screen.getByRole("button", { name: /lock now/i });
    expect(lock).toHaveAttribute("title", "Locks itself after 15 minutes idle");
    fireEvent.click(lock);
    expect(props.onLock).toHaveBeenCalled();
  });

  it("shows when the last sync finished", () => {
    renderSidebar({
      sync: {
        status: {
          configured: true,
          server_url: "https://vault.example.com",
          email: "user@example.com",
          device_id: "d1",
          pending_changes: 0,
          pending_uploads: 0,
        },
        lastSyncedAt: new Date(),
        error: null,
        syncing: false,
        attachmentsBlocked: 0,
        attachmentsMissing: 0,
        syncNow: vi.fn(),
      },
    });
    expect(screen.getByText("Synced just now")).toBeInTheDocument();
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
          pending_uploads: 0,
        },
        lastSyncedAt: null,
        error: "connection refused",
        syncing: false,
        attachmentsBlocked: 0,
        attachmentsMissing: 0,
        syncNow,
      },
    });
    expect(screen.getByText(/can’t sync right now. 1 change is waiting to sync./i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(syncNow).toHaveBeenCalled();
  });

  it("says it is offline when the server cannot be reached", () => {
    const { sync } = renderSidebar();
    renderSidebar({ sync: { ...sync, error: "could not reach the sync server" } });
    expect(screen.getByText(/offline. changes are kept on this device./i)).toBeInTheDocument();
  });

  it("says that sync is off without an account, and leads to the settings", () => {
    const { sync } = renderSidebar();
    const props = renderSidebar({ sync: { ...sync, status: { ...sync.status!, configured: false } } });
    fireEvent.click(screen.getByRole("button", { name: "Sync is off" }));
    expect(props.onSettings).toHaveBeenCalledTimes(1);
  });

  it("says when files could not be uploaded", () => {
    const sync = (attachmentsBlocked: number) => ({
      status: {
        configured: true,
        server_url: "https://vault.example.com",
        email: "user@example.com",
        device_id: "d1",
        pending_changes: 0,
        pending_uploads: attachmentsBlocked,
      },
      lastSyncedAt: new Date(),
      error: null,
      syncing: false,
      attachmentsBlocked,
      attachmentsMissing: 0,
      syncNow: vi.fn(),
    });
    renderSidebar({ sync: sync(2) });
    expect(screen.getByText("2 files couldn’t upload. Storage may be full.")).toBeInTheDocument();
  });

  it("says nothing about files when all of them uploaded", () => {
    renderSidebar();
    expect(screen.queryByText(/couldn’t upload/i)).not.toBeInTheDocument();
  });

  it("uses the singular for one file that could not upload", () => {
    renderSidebar({
      sync: {
        status: {
          configured: true,
          server_url: "https://vault.example.com",
          email: "user@example.com",
          device_id: "d1",
          pending_changes: 0,
          pending_uploads: 1,
        },
        lastSyncedAt: new Date(),
        error: null,
        syncing: false,
        attachmentsBlocked: 1,
        attachmentsMissing: 0,
        syncNow: vi.fn(),
      },
    });
    expect(screen.getByText("1 file couldn’t upload. Storage may be full.")).toBeInTheDocument();
  });
});
