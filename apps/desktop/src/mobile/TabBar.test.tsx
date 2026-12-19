import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TabBar } from "./TabBar";

describe("TabBar", () => {
  it("lists the three tabs and marks the active one", () => {
    render(<TabBar active="generator" onSelect={() => {}} />);
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generator" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Vault" })).not.toHaveAttribute("aria-current");
    expect(screen.queryByRole("button", { name: "SSH" })).not.toBeInTheDocument();
  });

  it("reports the tab that was tapped", () => {
    const onSelect = vi.fn();
    render(<TabBar active="vault" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(onSelect).toHaveBeenCalledWith("settings");
  });
});
