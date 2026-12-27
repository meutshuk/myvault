import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { EditorContext, useReportUnsaved, useUnsavedGuard } from "../lib/unsaved";
import { UnsavedDialog } from "./UnsavedDialog";

function Editor({ save }: { save: () => Promise<boolean> }) {
  const [name, setName] = useState("GitHub");
  useReportUnsaved({ name }, name, save);
  return <input aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} />;
}

/** A shell with one editor and one way out of it. */
function Shell({ save, onLeft }: { save: () => Promise<boolean>; onLeft: () => void }) {
  const guard = useUnsavedGuard();
  const [editing, setEditing] = useState(true);
  return (
    <EditorContext value={guard.report}>
      {editing && <Editor save={save} />}
      <button
        onClick={() =>
          guard.leave(() => {
            setEditing(false);
            onLeft();
          })
        }
      >
        Home
      </button>
      <UnsavedDialog {...guard} />
    </EditorContext>
  );
}

function setup(save = vi.fn().mockResolvedValue(true)) {
  const onLeft = vi.fn();
  render(<Shell save={save} onLeft={onLeft} />);
  return { save, onLeft };
}

const type = (value: string) => fireEvent.change(screen.getByLabelText("Name"), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("Leaving an editor", () => {
  it("asks nothing when nothing changed, or it was changed back", () => {
    const { onLeft } = setup();
    type("GitHub work");
    type("GitHub");
    press("Home");
    expect(onLeft).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks before losing a change, and keeps it when the person stays", () => {
    const { onLeft } = setup();
    type("GitHub work");
    press("Home");
    expect(screen.getByRole("alertdialog", { name: "Save your changes to GitHub work?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus();
    press("Keep editing");
    expect(onLeft).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveValue("GitHub work");
  });

  it("leaves without saving when told to discard", () => {
    const { onLeft, save } = setup();
    type("GitHub work");
    press("Home");
    press("Discard");
    expect(onLeft).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });

  it("saves first and then leaves", async () => {
    const { onLeft, save } = setup();
    type("GitHub work");
    press("Home");
    press("Save changes");
    await vi.waitFor(() => expect(onLeft).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("stays in the editor when saving fails", async () => {
    const { onLeft } = setup(vi.fn().mockResolvedValue(false));
    type("");
    press("Home");
    expect(screen.getByRole("alertdialog", { name: "Save your changes?" })).toBeInTheDocument();
    press("Save changes");
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(onLeft).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveValue("");
  });
});
