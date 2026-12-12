import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { HostKeyDialog } from "./HostKeyDialog";
import type { HostKeyPromptState } from "../terminal/useSessions";

const prompt = {
  session_id: "session-1",
  host: "10.0.0.5:2222",
  port: 2222,
  key_type: "ssh-ed25519",
  fingerprint: "SHA256:eCX0JCAxMIWiWW5CTArqllfOkOEEeYtq5ZYD33uAr2g",
};

const trustedFingerprint = "SHA256:nThbg6kXUpJWGl7E1IGOCspRomTxdCARLviKw6E5SY8";

beforeEach(() => resetFakeApi());

function unknownState(): HostKeyPromptState {
  return { kind: "unknown", prompt };
}

function mismatchState(): HostKeyPromptState {
  return { kind: "mismatch", prompt };
}

describe("HostKeyDialog", () => {
  it("shows the fingerprint and trusts explicitly, remembering by default", () => {
    const onRespond = vi.fn();
    render(
      <HostKeyDialog state={unknownState()} onRespond={onRespond} onDismiss={vi.fn()} />,
    );

    expect(screen.getByText(/SHA256:eCX0JCAx/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /presented host key/i })).toBeInTheDocument();
    expect(screen.getByText(/ssh_host_ed25519_key\.pub/)).toBeInTheDocument();
    expect(screen.getByText(/first connection to 10\.0\.0\.5:2222\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /trust and connect/i }));
    expect(onRespond).toHaveBeenCalledWith(true, true);
  });

  it("can trust once without remembering", () => {
    const onRespond = vi.fn();
    render(
      <HostKeyDialog state={unknownState()} onRespond={onRespond} onDismiss={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("checkbox", { name: /remember this host key/i }));
    fireEvent.click(screen.getByRole("button", { name: /trust and connect/i }));
    expect(onRespond).toHaveBeenCalledWith(true, false);
  });

  it("cancelling rejects the connection without remembering", () => {
    const onRespond = vi.fn();
    render(
      <HostKeyDialog state={unknownState()} onRespond={onRespond} onDismiss={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(onRespond).toHaveBeenCalledWith(false, false);
  });

  it("treats Escape as cancel", () => {
    const onRespond = vi.fn();
    render(<HostKeyDialog state={unknownState()} onRespond={onRespond} onDismiss={vi.fn()} />);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onRespond).toHaveBeenCalledWith(false, false);
  });

  it("keeps keyboard focus inside the dialog", () => {
    render(<HostKeyDialog state={unknownState()} onRespond={vi.fn()} onDismiss={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveFocus();

    const cancel = screen.getByRole("button", { name: /^cancel$/i });
    cancel.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(screen.getByRole("checkbox")).toHaveFocus();
  });

  it("blocks on mismatch with no override and compares both keys", async () => {
    fakeApi.itemGet.mockResolvedValue({
      type: "ssh_host",
      name: "prod-web",
      hostname: "10.0.0.5",
      port: 22,
      username: "deploy",
      auth: { method: "key", key_item_id: "k1" },
      host_keys: [{ key_type: "ssh-ed25519", fingerprint: trustedFingerprint, added_at: "2026-11-02T09:00:00Z" }],
      notes: "",
    });
    const onRespond = vi.fn();
    const onDismiss = vi.fn();
    render(
      <HostKeyDialog
        state={mismatchState()}
        hostId="h1"
        hostName="prod-web"
        onRespond={onRespond}
        onDismiss={onDismiss}
      />,
    );

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText(/the server’s key changed/i)).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: /picture of trusted key/i })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /picture of key presented now/i })).toBeInTheDocument();
    expect(screen.getByText(/trusted since 2 nov 2026/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /trust|replace|connect/i })).not.toBeInTheDocument();

    const keepBlocked = screen.getByRole("button", { name: /keep it blocked/i });
    expect(keepBlocked).toHaveFocus();
    fireEvent.click(keepBlocked);
    expect(onDismiss).toHaveBeenCalled();
    expect(onRespond).not.toHaveBeenCalled();
  });

  it("dismisses a mismatch with Escape and can open the server", () => {
    const onDismiss = vi.fn();
    const onShowHost = vi.fn();
    render(
      <HostKeyDialog state={mismatchState()} onRespond={vi.fn()} onDismiss={onDismiss} onShowHost={onShowHost} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /show server/i }));
    expect(onShowHost).toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(onDismiss).toHaveBeenCalled();
  });
});
