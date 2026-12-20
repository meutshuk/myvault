import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import type { AttachmentInfo } from "../../lib/ipc";
import { AttachmentsCard } from "./AttachmentsCard";

const scan: AttachmentInfo = {
  id: "a1",
  file_name: "passport-scan.pdf",
  size: 1_468_006,
  mime: "application/pdf",
  state: "synced",
};
const waitingUp: AttachmentInfo = { ...scan, id: "a2", file_name: "new-photo.png", size: 2048, state: "pending_upload" };
const waitingDown: AttachmentInfo = { ...scan, id: "a3", file_name: "contract.docx", size: 90_000, state: "missing" };

beforeEach(() => resetFakeApi());

describe("AttachmentsCard", () => {
  it("lists the files with their sizes and what each is waiting for", async () => {
    fakeApi.attachmentList.mockResolvedValue([scan, waitingUp, waitingDown]);
    render(<AttachmentsCard itemId="item-1" mode="manage" />);

    expect(await screen.findByText("passport-scan.pdf")).toBeInTheDocument();
    expect(screen.getByText(/1\.4 MB/)).toBeInTheDocument();
    expect(screen.getByText(/2 KB/)).toBeInTheDocument();
    expect(screen.getByText("Waiting to upload")).toBeInTheDocument();
    expect(screen.getByText("Waiting to download")).toBeInTheDocument();
    expect(fakeApi.attachmentList).toHaveBeenCalledWith("item-1");
    expect(screen.getByText(/up to 10 mb per file/i)).toBeInTheDocument();
  });

  it("adds a file, shows it, and tells the item page the item changed", async () => {
    const onChanged = vi.fn();
    fakeApi.attachmentList.mockResolvedValueOnce([]).mockResolvedValue([scan]);
    fakeApi.attachmentAdd.mockResolvedValue({ id: "a1", file_name: "passport-scan.pdf", size: 1_468_006, mime: "application/pdf" });
    render(<AttachmentsCard itemId="item-1" mode="manage" onChanged={onChanged} />);

    fireEvent.click(await screen.findByRole("button", { name: /add file/i }));

    expect(await screen.findByText("passport-scan.pdf")).toBeInTheDocument();
    expect(fakeApi.attachmentAdd).toHaveBeenCalledWith("item-1");
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Added passport-scan.pdf.");
  });

  it("does nothing when the file picker is cancelled", async () => {
    const onChanged = vi.fn();
    fakeApi.attachmentAdd.mockResolvedValue(null);
    render(<AttachmentsCard itemId="item-1" mode="manage" onChanged={onChanged} />);

    fireEvent.click(await screen.findByRole("button", { name: /add file/i }));

    await vi.waitFor(() => expect(fakeApi.attachmentAdd).toHaveBeenCalled());
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows why a file could not be added", async () => {
    fakeApi.attachmentAdd.mockRejectedValue("that file is larger than 10 MB");
    render(<AttachmentsCard itemId="item-1" mode="manage" />);

    fireEvent.click(await screen.findByRole("button", { name: /add file/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("that file is larger than 10 MB");
  });

  it("saves a file under a name the person picks", async () => {
    fakeApi.attachmentList.mockResolvedValue([scan]);
    fakeApi.attachmentSaveAs.mockResolvedValue(true);
    render(<AttachmentsCard itemId="item-1" mode="manage" />);

    fireEvent.click(await screen.findByRole("button", { name: "Save passport-scan.pdf as…" }));

    await vi.waitFor(() => expect(fakeApi.attachmentSaveAs).toHaveBeenCalledWith("item-1", "a1"));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved passport-scan.pdf.");
  });

  it("says nothing when the save dialog is cancelled", async () => {
    fakeApi.attachmentList.mockResolvedValue([scan]);
    fakeApi.attachmentSaveAs.mockResolvedValue(false);
    render(<AttachmentsCard itemId="item-1" mode="manage" />);

    fireEvent.click(await screen.findByRole("button", { name: "Save passport-scan.pdf as…" }));

    await vi.waitFor(() => expect(fakeApi.attachmentSaveAs).toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("cannot save a file that has not been downloaded yet", async () => {
    fakeApi.attachmentList.mockResolvedValue([waitingDown]);
    render(<AttachmentsCard itemId="item-1" mode="manage" />);

    expect(await screen.findByRole("button", { name: "Save contract.docx as…" })).toBeDisabled();
  });

  it("asks before removing a file, and keeps it if the person changes their mind", async () => {
    fakeApi.attachmentList.mockResolvedValue([scan]);
    render(<AttachmentsCard itemId="item-1" mode="manage" />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove passport-scan.pdf" }));
    const confirm = screen.getByRole("alertdialog", { name: /remove passport-scan.pdf\?/i });
    expect(within(confirm).getByText(/from all your devices/i)).toBeInTheDocument();
    expect(fakeApi.attachmentRemove).not.toHaveBeenCalled();

    fireEvent.click(within(confirm).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(fakeApi.attachmentRemove).not.toHaveBeenCalled();
    expect(screen.getByText("passport-scan.pdf")).toBeInTheDocument();
  });

  it("removes a file once confirmed and tells the item page", async () => {
    const onChanged = vi.fn();
    fakeApi.attachmentList.mockResolvedValueOnce([scan]).mockResolvedValue([]);
    fakeApi.attachmentRemove.mockResolvedValue(undefined);
    render(<AttachmentsCard itemId="item-1" mode="manage" onChanged={onChanged} />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove passport-scan.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove file" }));

    await vi.waitFor(() => expect(fakeApi.attachmentRemove).toHaveBeenCalledWith("item-1", "a1"));
    await vi.waitFor(() => expect(screen.queryByText("passport-scan.pdf")).not.toBeInTheDocument());
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Removed passport-scan.pdf.");
  });

  it("only lists the files in the editor", async () => {
    fakeApi.attachmentList.mockResolvedValue([scan]);
    render(<AttachmentsCard itemId="item-1" mode="view" />);

    expect(await screen.findByText("passport-scan.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText(/from the item page/i)).toBeInTheDocument();
  });

  it("asks for the item to be saved first when it is new", () => {
    render(<AttachmentsCard itemId={null} mode="view" />);

    expect(screen.getByText("Save the item to add files.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(fakeApi.attachmentList).not.toHaveBeenCalled();
  });

  it("reloads the list when a sync finishes", async () => {
    fakeApi.attachmentList.mockResolvedValueOnce([waitingDown]).mockResolvedValue([{ ...waitingDown, state: "synced" }]);
    const { rerender } = render(<AttachmentsCard itemId="item-1" mode="manage" refreshKey={1} />);
    expect(await screen.findByText("Waiting to download")).toBeInTheDocument();

    rerender(<AttachmentsCard itemId="item-1" mode="manage" refreshKey={2} />);

    await vi.waitFor(() => expect(screen.queryByText("Waiting to download")).not.toBeInTheDocument());
    expect(fakeApi.attachmentList).toHaveBeenCalledTimes(2);
  });

  it("shows a problem loading the list", async () => {
    fakeApi.attachmentList.mockRejectedValue("the vault is locked");
    render(<AttachmentsCard itemId="item-1" mode="manage" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("the vault is locked");
  });
});
