import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { HostKeyDialog } from "./HostKeyDialog";
import type { HostKeyPromptState } from "../terminal/useSessions";

const prompt = {
  session_id: "session-1",
  host: "10.0.0.5",
  port: 22,
  key_type: "ssh-ed25519",
  fingerprint: "SHA256:abcdef123456",
};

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

    expect(screen.getByText("SHA256:abcdef123456")).toBeInTheDocument();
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

  it("blocks on mismatch with no override", () => {
    const onRespond = vi.fn();
    const onDismiss = vi.fn();
    render(
      <HostKeyDialog state={mismatchState()} onRespond={onRespond} onDismiss={onDismiss} />,
    );

    expect(screen.getByText(/host key changed/i)).toBeInTheDocument();
    expect(screen.getByText("SHA256:abcdef123456")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /trust/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(onDismiss).toHaveBeenCalled();
    expect(onRespond).not.toHaveBeenCalled();
  });
});
