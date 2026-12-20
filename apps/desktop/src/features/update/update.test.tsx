import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { UpdateNotice } from "./UpdateNotice";
import { UpdateSettings } from "./UpdateSettings";

const settings = {
  auto_lock_secs: 300,
  clipboard_clear_secs: 45,
  auto_sync_secs: 60,
  auto_update_check: true,
  background_lock_secs: 60,
};
const newer = { version: "0.2.0", notes: "- Faster sync" };

beforeEach(() => resetFakeApi());

describe("UpdateNotice", () => {
  it("offers a newer version found at launch and installs it on request", async () => {
    fakeApi.settingsGet.mockResolvedValue(settings);
    fakeApi.updateCheck.mockResolvedValue(newer);
    render(<UpdateNotice />);

    expect(await screen.findByText(/0\.2\.0 is available/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /install and restart/i }));

    expect(fakeApi.updateInstall).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("button", { name: /installing/i })).toBeDisabled();
  });

  it("does not check when the setting is off", async () => {
    fakeApi.settingsGet.mockResolvedValue({ ...settings, auto_update_check: false, background_lock_secs: 60 });
    render(<UpdateNotice />);

    await waitFor(() => expect(fakeApi.settingsGet).toHaveBeenCalled());
    expect(fakeApi.updateCheck).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("stays silent when this is the latest version or the check fails", async () => {
    fakeApi.settingsGet.mockResolvedValue(settings);
    fakeApi.updateCheck.mockResolvedValue(null);
    const { unmount } = render(<UpdateNotice />);
    await waitFor(() => expect(fakeApi.updateCheck).toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    unmount();

    fakeApi.updateCheck.mockRejectedValue("could not check for updates");
    render(<UpdateNotice />);
    await waitFor(() => expect(fakeApi.updateCheck).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("goes away on Later", async () => {
    fakeApi.settingsGet.mockResolvedValue(settings);
    fakeApi.updateCheck.mockResolvedValue(newer);
    render(<UpdateNotice />);

    fireEvent.click(await screen.findByRole("button", { name: /later/i }));
    expect(screen.queryByText(/0\.2\.0 is available/)).not.toBeInTheDocument();
    expect(fakeApi.updateInstall).not.toHaveBeenCalled();
  });
});

describe("UpdateSettings", () => {
  it("shows the version and says when there is nothing newer", async () => {
    render(<UpdateSettings autoCheck onAutoCheckChange={vi.fn()} />);

    expect(await screen.findByText("Version 0.1.0")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /check for updates/i }));
    expect(await screen.findByText(/latest version/i)).toBeInTheDocument();
  });

  it("offers the install when a check finds one", async () => {
    fakeApi.updateCheck.mockResolvedValueOnce(newer);
    render(<UpdateSettings autoCheck onAutoCheckChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /check for updates/i }));
    expect(await screen.findByText(/version 0\.2\.0 is available/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /install and restart/i }));
    expect(fakeApi.updateInstall).toHaveBeenCalled();
  });

  it("shows why a check or an install failed", async () => {
    fakeApi.updateCheck.mockRejectedValueOnce("could not check for updates");
    render(<UpdateSettings autoCheck onAutoCheckChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /check for updates/i }));
    expect(await screen.findByText(/could not check for updates/i)).toBeInTheDocument();

    fakeApi.updateCheck.mockResolvedValueOnce(newer);
    fakeApi.updateInstall.mockRejectedValueOnce("the update could not be installed");
    fireEvent.click(screen.getByRole("button", { name: /check for updates/i }));
    fireEvent.click(await screen.findByRole("button", { name: /install and restart/i }));
    expect(await screen.findByText(/could not be installed/i)).toBeInTheDocument();
  });

  it("reports a change of the launch-check switch", () => {
    const onChange = vi.fn();
    render(<UpdateSettings autoCheck onAutoCheckChange={onChange} />);

    fireEvent.click(screen.getByLabelText(/check for updates at launch/i));
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
