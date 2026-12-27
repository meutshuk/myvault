import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CopyButton } from "./CopyButton";

describe("CopyButton", () => {
  it("reads as 'Copy' plus what it copies, and copies on click", () => {
    const onCopy = vi.fn();
    render(<CopyButton label="password" onCopy={onCopy} />);
    const button = screen.getByRole("button", { name: "Copy password" });
    expect(button).toHaveAttribute("title", "Copy password");
    fireEvent.click(button);
    expect(onCopy).toHaveBeenCalledTimes(1);
  });
});
