import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { EditorBar, FieldCard, FolderField, NameCard, NoteField, ValueRow } from "./ItemParts";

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
    const onCancel = vi.fn();
    render(
      <form>
        <EditorBar title="Edit login" busy={false} onCancel={onCancel} {...props} />
      </form>,
    );
    return onCancel;
  }

  it("names what is being edited as the screen's heading", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Edit login", level: 1 })).toBeInTheDocument();
  });

  it("cancels without submitting the form", () => {
    const onCancel = setup();
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveAttribute("type", "button");
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("submits the form with Save, or with the label it was given", () => {
    setup();
    expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("type", "submit");
    setup({ submitLabel: "Generate key" });
    expect(screen.getByRole("button", { name: "Generate key" })).toHaveAttribute("type", "submit");
  });

  it("cannot be submitted a second time while saving", () => {
    setup({ busy: true });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});

describe("NameCard", () => {
  it("is a labelled field that reports what is typed", () => {
    const onChange = vi.fn();
    render(<NameCard id="t" value="AWS" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "AWS Root" } });
    expect(onChange).toHaveBeenCalledWith("AWS Root");
  });

  it("takes the focus only when asked, so editing an item does not start in its name", () => {
    const { rerender } = render(<NameCard key="a" id="t" value="" onChange={() => {}} />);
    expect(screen.getByLabelText("Name")).not.toHaveFocus();
    rerender(<NameCard key="b" id="t" value="" onChange={() => {}} autoFocus />);
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });
});

describe("FolderField", () => {
  const folders = [
    { id: "f1", name: "Home" },
    { id: "f2", name: "Work" },
  ];

  it("lists No folder and every folder, with the item's folder chosen", () => {
    render(<FolderField folders={folders} value="f2" onChange={() => {}} />);
    const select = screen.getByLabelText("Folder") as HTMLSelectElement;
    expect([...select.options].map((option) => option.text)).toEqual(["No folder", "Home", "Work"]);
    expect(select.value).toBe("f2");
  });

  it("reads a folder that no longer exists as No folder", () => {
    render(<FolderField folders={folders} value="gone" onChange={() => {}} />);
    expect((screen.getByLabelText("Folder") as HTMLSelectElement).value).toBe("");
  });

  it("reports the folder id, or null for No folder", () => {
    const onChange = vi.fn();
    render(<FolderField folders={folders} value="f1" onChange={onChange} />);
    const select = screen.getByLabelText("Folder");
    fireEvent.change(select, { target: { value: "f2" } });
    expect(onChange).toHaveBeenLastCalledWith("f2");
    fireEvent.change(select, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

describe("NoteField", () => {
  it("is a labelled text area that reports what is typed", () => {
    const onChange = vi.fn();
    render(<NoteField id="n" value="" onChange={onChange} />);
    const note = screen.getByLabelText("Note");
    expect(note.tagName).toBe("TEXTAREA");
    fireEvent.change(note, { target: { value: "Rotate in May" } });
    expect(onChange).toHaveBeenCalledWith("Rotate in May");
  });

  it("can carry its own hint", () => {
    render(<NoteField id="n" placeholder="Owner, purpose" value="" onChange={() => {}} />);
    expect(screen.getByLabelText("Note")).toHaveAttribute("placeholder", "Owner, purpose");
  });
});
