import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Handlers the shell registers for SSH events, so a test can send one.
const events = vi.hoisted(() => ({ handlers: {} as Record<string, (payload: never) => void> }));
const mounts = vi.hoisted(() => ({ opened: 0, closed: 0 }));

vi.mock("@tauri-apps/api/app", () => ({
  onBackButtonPress: vi.fn(() => Promise.resolve({ unregister: () => {} })),
  exit: vi.fn(),
}));

vi.mock("../features/terminal/TerminalView", async () => {
  const { useEffect } = await import("react");
  return {
    TerminalView: ({ sessionId }: { sessionId: string }) => {
      useEffect(() => {
        mounts.opened += 1;
        return () => {
          mounts.closed += 1;
        };
      }, []);
      return <div data-testid={`terminal-${sessionId}`} />;
    },
  };
});

vi.mock("../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/ipc")>();
  const { fakeApi } = await import("../test/fakeIpc");
  const listener = (name: string) =>
    vi.fn((handler: (payload: never) => void) => {
      events.handlers[name] = handler;
      return Promise.resolve(() => {});
    });
  return {
    ...actual,
    api: fakeApi,
    onSyncCompleted: vi.fn().mockResolvedValue(() => {}),
    onSyncFailed: vi.fn().mockResolvedValue(() => {}),
    onSshOutput: listener("output"),
    onSshConnected: listener("connected"),
    onSshLatency: listener("latency"),
    onSshClosed: listener("closed"),
    onSshHostKeyUnknown: listener("unknown"),
    onSshHostKeyMismatch: listener("mismatch"),
  };
});

import type { ItemIndexEntry } from "../lib/ipc";
import { fakeApi, resetFakeApi } from "../test/fakeIpc";
import { MobileShell } from "./MobileShell";

const entry = (over: Partial<ItemIndexEntry> & Pick<ItemIndexEntry, "id" | "name">): ItemIndexEntry => ({
  item_type: "login",
  username: null,
  subtitle: null,
  updated_at: "2026-12-01T10:00:00Z",
  ...over,
});

const ITEMS = [
  entry({ id: "l1", name: "AWS Root Console" }),
  entry({ id: "h1", name: "prod-eu-1", item_type: "ssh_host", subtitle: "deploy@10.0.0.12:2222" }),
  entry({ id: "h2", name: "staging", item_type: "ssh_host", subtitle: "ubuntu@10.0.0.30" }),
];

const emit = (name: string, payload: unknown) => act(() => events.handlers[name](payload as never));

/** What the open session says about its connection. */
const sessionStatus = () => within(screen.getByRole("main")).getByRole("status");

async function openSshTab() {
  render(<MobileShell onLocked={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "SSH" }));
}

beforeEach(() => {
  resetFakeApi();
  mounts.opened = 0;
  mounts.closed = 0;
  fakeApi.itemList.mockResolvedValue(ITEMS);
  fakeApi.folderList.mockResolvedValue([]);
  fakeApi.sshConnect.mockResolvedValue("s1");
  fakeApi.generatePassword.mockResolvedValue("generated-Pw-1");
});

describe("SSH tab", () => {
  it("lists only the saved servers", async () => {
    await openSshTab();
    expect(await screen.findByRole("button", { name: "Connect to prod-eu-1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect to staging" })).toBeInTheDocument();
    expect(screen.queryByText("AWS Root Console")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Servers 2" })).toBeInTheDocument();
  });

  it("says how to add a server when there are none", async () => {
    fakeApi.itemList.mockResolvedValue([ITEMS[0]]);
    await openSshTab();
    expect(await screen.findByText("No servers yet")).toBeInTheDocument();
  });

  it("connects by host id only and opens the session", async () => {
    await openSshTab();
    fireEvent.click(await screen.findByRole("button", { name: "Connect to prod-eu-1" }));

    await waitFor(() => expect(fakeApi.sshConnect).toHaveBeenCalledWith("h1"));
    expect(await screen.findByTestId("terminal-s1")).toBeVisible();
    expect(screen.getByRole("heading", { name: "prod-eu-1" })).toBeInTheDocument();
    expect(sessionStatus()).toHaveTextContent("Connecting");

    emit("connected", { session_id: "s1" });
    await waitFor(() => expect(sessionStatus()).toHaveTextContent("Connected"));
    emit("latency", { session_id: "s1", millis: 42 });
    await waitFor(() => expect(sessionStatus()).toHaveTextContent("42 ms"));
  });

  it("gives a session the whole screen and brings the tabs back on the list", async () => {
    await openSshTab();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Connect to prod-eu-1" }));
    await screen.findByTestId("terminal-s1");
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
  });

  it("shows why a connection could not start and stays on the list", async () => {
    fakeApi.sshConnect.mockRejectedValue(new Error("No saved sign-in for this server"));
    await openSshTab();
    fireEvent.click(await screen.findByRole("button", { name: "Connect to staging" }));
    expect(await screen.findByText(/connect to staging.*No saved sign-in for this server/i)).toBeInTheDocument();
    expect(screen.queryByTestId("terminal-s1")).not.toBeInTheDocument();
  });

  it("keeps the terminal when you leave the tab and come back", async () => {
    await openSshTab();
    fireEvent.click(await screen.findByRole("button", { name: "Connect to prod-eu-1" }));
    await screen.findByTestId("terminal-s1");

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Generator" }));
    expect(screen.getByTestId("terminal-s1")).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "SSH" }));
    // The tab starts at its list; the session is one tap away.
    const sessionRow = (await screen.findByText("Connecting", { selector: ".row-sub" })).closest("button");
    fireEvent.click(sessionRow as HTMLElement);
    expect(screen.getByTestId("terminal-s1")).toBeVisible();
    expect(mounts.opened).toBe(1);
    expect(mounts.closed).toBe(0);
  });

  it("offers to reconnect or close when the connection ends", async () => {
    fakeApi.sshConnect.mockResolvedValueOnce("s1").mockResolvedValueOnce("s2");
    await openSshTab();
    fireEvent.click(await screen.findByRole("button", { name: "Connect to prod-eu-1" }));
    await screen.findByTestId("terminal-s1");

    emit("closed", { session_id: "s1", reason: "Connection reset by peer" });
    expect(await screen.findByText("Connection reset by peer")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Disconnect" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    await waitFor(() => expect(fakeApi.sshConnect).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("terminal-s2")).toBeVisible();
    expect(screen.queryByTestId("terminal-s1")).not.toBeInTheDocument();
  });

  it("closing a finished session returns to the list", async () => {
    await openSshTab();
    fireEvent.click(await screen.findByRole("button", { name: "Connect to prod-eu-1" }));
    await screen.findByTestId("terminal-s1");
    emit("closed", { session_id: "s1", reason: "disconnected" });
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("terminal-s1")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Servers 2" })).toBeInTheDocument();
  });

  it("asks before trusting a new server key, and answers through Rust", async () => {
    fakeApi.itemGet.mockResolvedValue({ type: "ssh_host", host_keys: [] });
    await openSshTab();
    fireEvent.click(await screen.findByRole("button", { name: "Connect to prod-eu-1" }));
    await screen.findByTestId("terminal-s1");

    emit("unknown", {
      session_id: "s1",
      host: "10.0.0.12",
      port: 2222,
      key_type: "ssh-ed25519",
      fingerprint: "SHA256:abc",
    });
    fireEvent.click(await screen.findByRole("button", { name: /trust and connect/i }));
    await waitFor(() => expect(fakeApi.sshRespondHostkey).toHaveBeenCalledWith("s1", true, true));
  });

  it("ends the session when Disconnect is pressed", async () => {
    await openSshTab();
    fireEvent.click(await screen.findByRole("button", { name: "Connect to prod-eu-1" }));
    await screen.findByTestId("terminal-s1");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(fakeApi.terminalDisconnect).toHaveBeenCalledWith("s1");
    expect(await screen.findByRole("button", { name: "Reconnect" })).toBeInTheDocument();
  });
});
