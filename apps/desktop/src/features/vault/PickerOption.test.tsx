import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PickerOption } from "./PickerOption";

describe("PickerOption", () => {
  it("is a button named by its label, coloured for its kind of item", () => {
    render(<PickerOption tone="card" icon="card" label="Add a credit card" onClick={() => {}} />);
    const option = screen.getByRole("button", { name: "Add a credit card" });
    expect(option).toHaveClass("picker-option", "is-card");
    expect(option).toHaveAttribute("type", "button");
  });

  it("shows the item's icon first and the arrow last", () => {
    render(<PickerOption tone="key" icon="key" label="Store an SSH key" onClick={() => {}} />);
    const option = screen.getByRole("button");
    const [first, last] = [option.firstElementChild!, option.lastElementChild!];
    expect(first.tagName.toLowerCase()).toBe("svg");
    expect(last.tagName.toLowerCase()).toBe("svg");
    expect(first).not.toBe(last);
    expect(option.querySelector(".picker-label")).toHaveTextContent("Store an SSH key");
  });

  it("chooses on click", () => {
    const onClick = vi.fn();
    render(<PickerOption tone="note" icon="note" label="Create a secure note" onClick={onClick} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
