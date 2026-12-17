import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Segmented } from "./Segmented";

const OPTIONS = [
  { value: "import", label: "Import" },
  { value: "export", label: "Export" },
] as const;

describe("Segmented", () => {
  it("is a named group with exactly one option pressed", () => {
    render(<Segmented label="Import or export" options={[...OPTIONS]} value="export" onChange={() => {}} />);
    expect(screen.getByRole("group", { name: "Import or export" })).toHaveClass("segmented");
    expect(screen.getByRole("button", { name: "Export" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Import" })).toHaveAttribute("aria-pressed", "false");
  });

  it("can be named by a label that is already on screen", () => {
    render(
      <>
        <span id="auth-label">Sign in with</span>
        <Segmented labelledBy="auth-label" options={[...OPTIONS]} value="import" onChange={() => {}} />
      </>,
    );
    expect(screen.getByRole("group", { name: "Sign in with" })).toBeInTheDocument();
  });

  it("reports the option that was clicked", () => {
    const onChange = vi.fn();
    render(<Segmented label="Mode" options={[...OPTIONS]} value="import" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(onChange).toHaveBeenCalledWith("export");
  });

  it("reports a click on the option that is already chosen too", () => {
    const onChange = vi.fn();
    render(<Segmented label="Mode" options={[...OPTIONS]} value="import" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(onChange).toHaveBeenCalledWith("import");
  });

  it("keeps an extra class for layout", () => {
    render(<Segmented className="auth-mode" label="Mode" options={[...OPTIONS]} value="import" onChange={() => {}} />);
    expect(screen.getByRole("group")).toHaveAttribute("class", "segmented auth-mode");
  });
});
