import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { EditorBar, FavoriteButton, FieldCard, FolderCard, NoteCard, TitleCard, ValueRow } from "./ItemParts";

describe("FavoriteButton", () => {
  it("offers to add, and reflects that it is not a favourite", () => {
    render(<FavoriteButton favorite={false} onToggle={() => {}} />);
    expect(screen.getByRole("button", { name: "Add to favorites" })).toHaveAttribute("aria-pressed", "false");
  });

  it("offers to remove when it is one, and toggles on click", () => {
    const onToggle = vi.fn();
    render(<FavoriteButton favorite onToggle={onToggle} />);
    const star = screen.getByRole("button", { name: "Remove from favorites" });
    expect(star).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(star);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("does nothing while disabled", () => {
    const onToggle = vi.fn();
    render(<FavoriteButton favorite={false} onToggle={onToggle} disabled />);
    fireEvent.click(screen.getByRole("button"));
    expect(onToggle).not.toHaveBeenCalled();
  });
});

describe("FieldCard and ValueRow", () => {
  it("shows a value under its label, with the actions beside it only when there are some", () => {
    const { rerender, container } = render(
      <FieldCard>
        <ValueRow label="Username">ops@acme.dev</ValueRow>
      </FieldCard>,
    );
    expect(container.querySelector(".field-card")).toHaveClass("card");
    expect(screen.getByText("Username")).toHaveClass("cell-label");
    expect(screen.getByText("ops@acme.dev")).toHaveClass("value-text");
    expect(container.querySelector(".value-actions")).toBeNull();

    rerender(
      <FieldCard>
        <ValueRow label="Username" actions={<button type="button">Copy</button>}>
          ops@acme.dev
        </ValueRow>
      </FieldCard>,
    );
    expect(container.querySelector(".value-actions")).toContainElement(screen.getByRole("button", { name: "Copy" }));
  });

  it("can set the value in monospace and align the actions to the top", () => {
    const { container } = render(
      <ValueRow label="Public key" mono alignTop>
        ssh-ed25519 AAAA
      </ValueRow>,
    );
    expect(container.querySelector(".value-text")).toHaveClass("mono");
    expect(container.querySelector(".value-row")).toHaveClass("is-top");
  });
});

describe("EditorBar", () => {
  function setup(props: Partial<Parameters<typeof EditorBar>[0]> = {}) {
    const handlers = { onCancel: vi.fn(), onToggleFavorite: vi.fn() };
    render(
      <form>
        <EditorBar submitLabel="Save changes" busy={false} favorite={false} {...handlers} {...props} />
      </form>,
    );
    return handlers;
  }

  it("cancels without submitting the form", () => {
    const { onCancel } = setup();
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveAttribute("type", "button");
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("submits with the label it was given, and is disabled while busy", () => {
    setup();
    expect(screen.getByRole("button", { name: "Save changes" })).toHaveAttribute("type", "submit");
  });

  it("cannot be submitted a second time while saving", () => {
    setup({ busy: true });
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("toggles the favourite from the bar", () => {
    const { onToggleFavorite } = setup({ favorite: true });
    fireEvent.click(screen.getByRole("button", { name: "Remove from favorites" }));
    expect(onToggleFavorite).toHaveBeenCalledTimes(1);
  });
});

describe("TitleCard", () => {
  it("is labelled with the kind of item and suggests an untitled one", () => {
    render(<TitleCard id="t" kind="Login" value="" onChange={() => {}} />);
    expect(screen.getByLabelText("Title (Login)")).toHaveAttribute("placeholder", "Untitled login");
  });

  it("reports what is typed", () => {
    const onChange = vi.fn();
    render(<TitleCard id="t" kind="Login" value="AWS" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Title (Login)"), { target: { value: "AWS Root" } });
    expect(onChange).toHaveBeenCalledWith("AWS Root");
  });
});

describe("FolderCard", () => {
  const folders = [
    { id: "f1", name: "Home" },
    { id: "f2", name: "Work" },
  ];

  it("lists No folder and every folder, with the item's folder chosen", () => {
    render(<FolderCard folders={folders} value="f2" onChange={() => {}} />);
    const select = screen.getByLabelText("Folder") as HTMLSelectElement;
    expect([...select.options].map((option) => option.text)).toEqual(["No folder", "Home", "Work"]);
    expect(select.value).toBe("f2");
  });

  it("reads a folder that no longer exists as No folder", () => {
    render(<FolderCard folders={folders} value="gone" onChange={() => {}} />);
    expect((screen.getByLabelText("Folder") as HTMLSelectElement).value).toBe("");
  });

  it("reports the folder id, or null for No folder", () => {
    const onChange = vi.fn();
    render(<FolderCard folders={folders} value="f1" onChange={onChange} />);
    const select = screen.getByLabelText("Folder");
    fireEvent.change(select, { target: { value: "f2" } });
    expect(onChange).toHaveBeenLastCalledWith("f2");
    fireEvent.change(select, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

describe("NoteCard", () => {
  it("is a labelled text area that reports what is typed", () => {
    const onChange = vi.fn();
    render(<NoteCard id="n" value="" onChange={onChange} />);
    const note = screen.getByLabelText("Note");
    expect(note.tagName).toBe("TEXTAREA");
    fireEvent.change(note, { target: { value: "Rotate in May" } });
    expect(onChange).toHaveBeenCalledWith("Rotate in May");
  });

  it("can carry its own label and hint", () => {
    render(<NoteCard id="n" label="Comment" placeholder="Anything else" value="" onChange={() => {}} />);
    expect(screen.getByLabelText("Comment")).toHaveAttribute("placeholder", "Anything else");
  });
});
