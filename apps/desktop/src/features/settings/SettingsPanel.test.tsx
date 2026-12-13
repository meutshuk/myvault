import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SettingsPanel } from "./SettingsPanel";

const settings = { auto_lock_secs: 300, clipboard_clear_secs: 45, auto_sync_secs: 60 };

describe("SettingsPanel", () => {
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
});
