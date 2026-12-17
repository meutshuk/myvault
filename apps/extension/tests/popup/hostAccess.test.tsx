import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { HostAccess } from "../../src/popup/HostAccess";

const has = vi.fn();
const request = vi.fn();
vi.mock("../../src/popup/siteAccess", () => ({
  hasHostAccess: () => has(),
  requestHostAccess: () => request(),
}));

beforeEach(() => {
  has.mockReset();
  request.mockReset();
});

describe("HostAccess", () => {
  it("shows nothing when access is already allowed (Chromium, or Firefox after the person agreed)", async () => {
    has.mockResolvedValue(true);
    render(<HostAccess />);
    await waitFor(() => expect(has).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Site access" })).not.toBeInTheDocument();
  });

  it("asks on Firefox until the person allows it, then goes away", async () => {
    has.mockResolvedValue(false);
    request.mockResolvedValue(true);
    render(<HostAccess />);
    fireEvent.click(await screen.findByRole("button", { name: "Allow on all sites" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Site access" })).not.toBeInTheDocument());
  });

  it("stays when the person says no", async () => {
    has.mockResolvedValue(false);
    request.mockResolvedValue(false);
    render(<HostAccess />);
    fireEvent.click(await screen.findByRole("button", { name: "Allow on all sites" }));
    await waitFor(() => expect(request).toHaveBeenCalled());
    expect(screen.getByRole("region", { name: "Site access" })).toBeInTheDocument();
  });
});
