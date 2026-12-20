import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { SettingsPanel } from "./SettingsPanel";

const settings = { auto_lock_secs: 300, clipboard_clear_secs: 45, auto_sync_secs: 60, auto_update_check: true, background_lock_secs: 60 };

beforeEach(() => resetFakeApi());

describe("SettingsPanel", () => {
  it("has the recovery kit and the master password change under Security", async () => {
    fakeApi.recoveryStatus.mockResolvedValue({ configured: false, created_at: null });
    render(<SettingsPanel settings={settings} onSave={vi.fn()} />);

    const security = screen.getByRole("region", { name: /^security$/i });
    expect(await screen.findByRole("heading", { name: /^recovery kit$/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /change master password/i })).toBeInTheDocument();
    expect(security).toContainElement(screen.getByRole("heading", { name: /^recovery kit$/i }));
    // The kit comes before the password change: it is the one that protects against losing it.
    const headings = screen.getAllByRole("heading").map((heading) => heading.textContent);
    expect(headings.indexOf("Recovery kit")).toBeLessThan(headings.indexOf("Change master password"));
  });

  it("saves a change as soon as it is made", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SettingsPanel settings={settings} onSave={onSave} />);

    fireEvent.change(screen.getByLabelText(/lock when idle/i), { target: { value: "900" } });

    expect(onSave).toHaveBeenCalledWith({ ...settings, auto_lock_secs: 900 });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("puts the old value back when saving fails", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("disk full"));
    render(<SettingsPanel settings={settings} onSave={onSave} />);

    const select = screen.getByLabelText(/clear copied secrets/i);
    fireEvent.change(select, { target: { value: "15" } });

    expect(await screen.findByText(/couldn’t save that change/i)).toBeInTheDocument();
    expect(select).toHaveValue("45");
  });

  it("saves the update-check switch with the other settings", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SettingsPanel settings={settings} onSave={onSave} />);

    fireEvent.click(screen.getByLabelText(/check for updates at launch/i));

    expect(onSave).toHaveBeenCalledWith({ ...settings, auto_update_check: false, background_lock_secs: 60 });
  });
});

describe("SettingsPanel background lock", () => {
  const phone = { ...settings, background_lock_secs: 60 };
  const realAgent = navigator.userAgent;
  function pretendToBe(agent: string) {
    Object.defineProperty(navigator, "userAgent", { value: agent, configurable: true });
  }
  afterEach(() => pretendToBe(realAgent));

  it("is offered on the phone and saved when changed", async () => {
    pretendToBe("Mozilla/5.0 (Linux; Android 16) AppleWebKit Mobile");
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<SettingsPanel settings={phone} onSave={onSave} />);

    const select = screen.getByLabelText(/lock when you leave the app/i);
    expect(select).toHaveValue("60");
    expect(screen.getByText(/always locks when the screen turns off/i)).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "0" } });
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ ...phone, background_lock_secs: 0 }));
  });

  it("is not shown on the desktop", () => {
    render(<SettingsPanel settings={phone} onSave={vi.fn()} />);
    expect(screen.queryByLabelText(/lock when you leave the app/i)).not.toBeInTheDocument();
  });
});
