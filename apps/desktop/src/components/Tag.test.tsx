import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Tag } from "./Tag";

describe("Tag", () => {
  it("is a neutral .tag pill by default", () => {
    render(<Tag>PDF</Tag>);
    expect(screen.getByText("PDF")).toHaveAttribute("class", "tag");
  });

  it.each([
    ["trust", "tag tag-trust"],
    ["danger", "tag tag-danger"],
    ["dark", "tag tag-dark"],
  ] as const)("colours the %s tone", (tone, classes) => {
    render(<Tag tone={tone}>Label</Tag>);
    expect(screen.getByText("Label")).toHaveAttribute("class", classes);
  });

  it("draws an icon before its text and keeps extra classes and attributes", () => {
    const { container } = render(
      <Tag icon="folder" className="detail-folder" title="Folder: Work">
        Work
      </Tag>,
    );
    const pill = screen.getByTitle("Folder: Work");
    expect(pill).toHaveClass("tag", "detail-folder");
    expect(pill.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(container).toHaveTextContent("Work");
  });

  it("draws no icon unless asked", () => {
    const { container } = render(<Tag>Plain</Tag>);
    expect(container.querySelector("svg")).toBeNull();
  });
});
