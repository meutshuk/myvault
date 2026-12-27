import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ItemIndexEntry } from "../../../lib/ipc";
import { ColouredSecret, LinkedHosts, LinkedItem, NoteBlock } from "./parts";

const ITEMS: ItemIndexEntry[] = [
  { id: "k1", item_type: "ssh_key", name: "prod-bastion", username: null, updated_at: "2026-12-01T00:00:00Z" },
];

describe("ColouredSecret", () => {
  it("keeps the text but colours digits and symbols apart from letters", () => {
    const { container } = render(<ColouredSecret value="aB3$" />);
    expect(container).toHaveTextContent("aB3$");
    const spans = [...container.querySelectorAll("span")];
    expect(spans.map((span) => span.getAttribute("class"))).toEqual([null, null, "char-digit", "char-symbol"]);
  });
});

describe("LinkedItem", () => {
  it("opens the item it names", () => {
    const onSelect = vi.fn();
    render(<LinkedItem id="k1" items={ITEMS} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "prod-bastion" }));
    expect(onSelect).toHaveBeenCalledWith("k1");
  });

  it("is plain text where nothing can be opened", () => {
    render(<LinkedItem id="k1" items={ITEMS} />);
    expect(screen.getByText("prod-bastion")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says so when the item is in the trash or gone", () => {
    render(<LinkedItem id="gone" items={ITEMS} onSelect={() => {}} />);
    expect(screen.getByText("An item that is in the trash or was deleted")).toBeInTheDocument();
  });
});

describe("LinkedHosts", () => {
  it("opens the host that is chosen", () => {
    const onSelect = vi.fn();
    const hosts = [
      { id: "h1", name: "web-01" },
      { id: "h2", name: "db-primary" },
    ];
    render(<LinkedHosts hosts={hosts} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "db-primary" }));
    expect(onSelect).toHaveBeenCalledWith("h2");
  });
});

describe("NoteBlock", () => {
  it("shows a note under its label", () => {
    render(<NoteBlock text="Rotated quarterly." copy={<button type="button">Copy note</button>} />);
    expect(screen.getByText("Note")).toBeInTheDocument();
    expect(screen.getByText("Rotated quarterly.")).toHaveClass("prose");
    expect(screen.getByRole("button", { name: "Copy note" })).toBeInTheDocument();
  });
});
