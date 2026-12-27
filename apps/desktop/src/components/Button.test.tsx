import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { Button, IconButton } from "./Button";

describe("Button", () => {
  it("is a plain .btn by default", () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("class", "btn");
  });

  it("never submits a form unless it is told to", () => {
    const submit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <form onSubmit={submit}>
        <Button>Cancel</Button>
        <Button type="submit" variant="primary">
          Save
        </Button>
      </form>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["primary", "btn btn-primary"],
    ["tonal", "btn btn-tonal"],
    ["quiet", "btn btn-quiet"],
    ["danger", "btn btn-danger"],
    ["danger-solid", "btn btn-danger-solid"],
  ] as const)("maps the %s variant onto its style", (variant, classes) => {
    render(<Button variant={variant}>Go</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("class", classes);
  });

  it("combines a size with a variant and keeps extra classes", () => {
    render(
      <Button variant="primary" size="large" className="auth-wide">
        Continue
      </Button>,
    );
    expect(screen.getByRole("button")).toHaveAttribute("class", "btn btn-large btn-primary auth-wide");
  });

  it("draws link variants as text, without the button box or a size", () => {
    render(
      <>
        <Button variant="link" size="small">
          Resend
        </Button>
        <Button variant="link-danger">Sign out</Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Resend" })).toHaveAttribute("class", "btn-link");
    expect(screen.getByRole("button", { name: "Sign out" })).toHaveAttribute("class", "btn-link btn-link-danger");
  });

  it("passes through native props and a ref", () => {
    const onClick = vi.fn();
    const ref = createRef<HTMLButtonElement>();
    render(
      <Button ref={ref} disabled onClick={onClick} aria-describedby="why">
        Wait
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Wait" });
    expect(ref.current).toBe(button);
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-describedby", "why");
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("IconButton", () => {
  it("is named and titled by its label, and draws its icon", () => {
    const { container } = render(<IconButton icon="trash" label="Delete note" />);
    const button = screen.getByRole("button", { name: "Delete note" });
    expect(button).toHaveAttribute("title", "Delete note");
    expect(button).toHaveAttribute("type", "button");
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("is the plain borderless icon unless it is bordered", () => {
    render(
      <>
        <IconButton icon="copy" label="Copy" />
        <IconButton icon="copy" label="Copy small" size="small" />
        <IconButton icon="starFill" label="Remove from favorites" tone="favorite" />
        <IconButton icon="trash" label="Remove" tone="danger" />
      </>,
    );
    expect(screen.getByRole("button", { name: "Copy" })).toHaveAttribute("class", "icon-btn");
    expect(screen.getByRole("button", { name: "Copy small" })).toHaveAttribute("class", "icon-btn is-small");
    expect(screen.getByRole("button", { name: "Remove from favorites" })).toHaveAttribute("class", "icon-btn is-favorite");
    expect(screen.getByRole("button", { name: "Remove" })).toHaveAttribute("class", "icon-btn is-danger");
  });

  it("draws a bordered square for header actions", () => {
    render(
      <>
        <IconButton bordered icon="star" label="Add to favorites" />
        <IconButton bordered tone="favorite" icon="starFill" label="Remove from favorites" />
        <IconButton bordered tone="danger" icon="trash" label="Delete" />
      </>,
    );
    expect(screen.getByRole("button", { name: "Add to favorites" })).toHaveAttribute("class", "btn btn-icon");
    expect(screen.getByRole("button", { name: "Remove from favorites" })).toHaveAttribute(
      "class",
      "btn btn-icon is-favorite",
    );
    expect(screen.getByRole("button", { name: "Delete" })).toHaveAttribute("class", "btn btn-icon is-danger");
  });

  it("lets a caller give a shorter tooltip than its accessible name", () => {
    render(<IconButton icon="edit" label="Rename Work" title="Rename" />);
    const button = screen.getByRole("button", { name: "Rename Work" });
    expect(button).toHaveAttribute("title", "Rename");
  });

  it("passes aria-pressed and clicks through", () => {
    const onClick = vi.fn();
    render(<IconButton icon="eye" label="Show password" aria-pressed={false} onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Show password" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
