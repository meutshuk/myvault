import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/ipc")>();
  const { fakeApi } = await import("../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import type { AutofillCandidate, AutofillCandidates, AutofillRequest } from "../lib/ipc";
import { fakeApi, resetFakeApi } from "../test/fakeIpc";
import { FillPicker, SaveLogin } from "./AutofillFlow";
import { useAutofillPending } from "./useAutofillPending";

const web: AutofillRequest = { caller_package: "com.android.chrome", web_domain: "github.com", web_scheme: "https", cross_origin_frame: false };
const app: AutofillRequest = { caller_package: "com.bank.app", cross_origin_frame: false };

const github: AutofillCandidate = { id: "gh", name: "GitHub", username: "octo", icon: null, favorite: false, matched: "exact" };
const other: AutofillCandidate = { id: "ot", name: "Work mail", username: "me@work.test", icon: null, favorite: false, matched: null };

function candidates(over: Partial<AutofillCandidates> = {}): AutofillCandidates {
  return {
    asker: { kind: "web", label: "github.com", caution: null },
    matches: [github],
    results: [],
    ...over,
  };
}

beforeEach(() => {
  resetFakeApi();
  fakeApi.autofillCandidates.mockResolvedValue(candidates());
  fakeApi.autofillFill.mockResolvedValue(undefined);
  fakeApi.autofillCancel.mockResolvedValue(undefined);
  fakeApi.autofillRememberApp.mockResolvedValue(undefined);
  fakeApi.autofillSaveConfirm.mockResolvedValue(undefined);
});

describe("FillPicker", () => {
  it("shows who is asking and the logins for it, and fills the one tapped", async () => {
    const onDone = vi.fn();
    render(<FillPicker request={web} onDone={onDone} />);

    expect(await screen.findByText("github.com")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /GitHub/ }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fakeApi.autofillFill).toHaveBeenCalledWith(web, "gh", false);
  });

  it("says when nothing is saved for the asker", async () => {
    fakeApi.autofillCandidates.mockResolvedValue(
      candidates({ asker: { kind: "app", label: "com.bank.app", caution: null }, matches: [] }),
    );
    render(<FillPicker request={app} onDone={() => {}} />);
    expect(await screen.findByText(/no saved login for com\.bank\.app/i)).toBeInTheDocument();
  });

  it("holds every row until the person accepts a plain-http page", async () => {
    fakeApi.autofillCandidates.mockResolvedValue(
      candidates({ asker: { kind: "web", label: "github.com", caution: "insecure" } }),
    );
    render(<FillPicker request={{ ...web, web_scheme: "http" }} onDone={() => {}} />);

    expect(await screen.findByText(/does not use https/i)).toBeInTheDocument();
    const row = await screen.findByRole("button", { name: /GitHub/ });
    expect(row).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /fill anyway/i }));
    expect(row).toBeEnabled();
    fireEvent.click(row);
    await waitFor(() => expect(fakeApi.autofillFill).toHaveBeenCalledWith(expect.anything(), "gh", true));
  });

  it("warns about a form in another site's frame", async () => {
    fakeApi.autofillCandidates.mockResolvedValue(
      candidates({ asker: { kind: "web", label: "github.com", caution: "cross_origin" } }),
    );
    render(<FillPicker request={{ ...web, cross_origin_frame: true }} onDone={() => {}} />);
    expect(await screen.findByText(/different site than the page/i)).toBeInTheDocument();
  });

  it("searches all logins, and asks before using one that is not saved for the asker", async () => {
    fakeApi.autofillCandidates.mockImplementation((_request, query) =>
      Promise.resolve(candidates({ results: query ? [other] : [] })),
    );
    const onDone = vi.fn();
    render(<FillPicker request={web} onDone={onDone} />);
    await screen.findByRole("button", { name: /GitHub/ });

    fireEvent.change(screen.getByLabelText(/search all logins/i), { target: { value: "work" } });
    fireEvent.click(await screen.findByRole("button", { name: /Work mail/ }));

    expect(await screen.findByRole("dialog", { name: /use another login/i })).toBeInTheDocument();
    expect(fakeApi.autofillFill).not.toHaveBeenCalled();
    // A website cannot be remembered, only an app.
    expect(screen.queryByRole("button", { name: /remember/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /fill once/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fakeApi.autofillFill).toHaveBeenCalledWith(web, "ot", false);
    expect(fakeApi.autofillRememberApp).not.toHaveBeenCalled();
  });

  it("can remember an app for the login it was filled from", async () => {
    fakeApi.autofillCandidates.mockImplementation((_request, query) =>
      Promise.resolve(
        candidates({ asker: { kind: "app", label: "com.bank.app", caution: null }, matches: [], results: query ? [other] : [] }),
      ),
    );
    const onDone = vi.fn();
    render(<FillPicker request={app} onDone={onDone} />);
    fireEvent.change(await screen.findByLabelText(/search all logins/i), { target: { value: "work" } });
    fireEvent.click(await screen.findByRole("button", { name: /Work mail/ }));
    fireEvent.click(await screen.findByRole("button", { name: /fill and remember/i }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fakeApi.autofillRememberApp).toHaveBeenCalledWith(app, "ot");
    expect(fakeApi.autofillFill).toHaveBeenCalledWith(app, "ot", false);
  });

  it("cancelling tells the phone and closes", async () => {
    const onDone = vi.fn();
    render(<FillPicker request={web} onDone={onDone} />);
    await screen.findByRole("button", { name: /GitHub/ });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fakeApi.autofillCancel).toHaveBeenCalled();
    expect(fakeApi.autofillFill).not.toHaveBeenCalled();
  });

  it("shows an error and stays when the fill fails", async () => {
    fakeApi.autofillFill.mockRejectedValue("internal error");
    const onDone = vi.fn();
    render(<FillPicker request={web} onDone={onDone} />);
    fireEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
    expect(await screen.findByText(/internal error/i)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe("SaveLogin", () => {
  const offer = {
    asker: { kind: "web" as const, label: "shop.example", caution: null },
    username: "me@mail.test",
    suggested_name: "shop.example",
    existing: [],
  };

  it("saves a new login under the name given, and never shows a password", async () => {
    const onDone = vi.fn();
    render(<SaveLogin offer={offer} onDone={onDone} />);
    expect(screen.getByText("me@mail.test")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/name for a new login/i), { target: { value: "Shop" } });
    fireEvent.click(screen.getByRole("button", { name: /save as new login/i }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fakeApi.autofillSaveConfirm).toHaveBeenCalledWith("Shop", null);
  });

  it("offers to update a login that has the same username", async () => {
    const onDone = vi.fn();
    render(<SaveLogin offer={{ ...offer, existing: [{ ...github, username: "me@mail.test" }] }} onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: /update github/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fakeApi.autofillSaveConfirm).toHaveBeenCalledWith("shop.example", "gh");
  });

  it("will not save without a name, and 'not now' discards the capture", async () => {
    const onDone = vi.fn();
    render(<SaveLogin offer={offer} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText(/name for a new login/i), { target: { value: "  " } });
    expect(screen.getByRole("button", { name: /save as new login/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /not now/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fakeApi.autofillCancel).toHaveBeenCalled();
    expect(fakeApi.autofillSaveConfirm).not.toHaveBeenCalled();
  });

  it("shows the error when saving fails", async () => {
    fakeApi.autofillSaveConfirm.mockRejectedValue("invalid input");
    render(<SaveLogin offer={offer} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /save as new login/i }));
    expect(await screen.findByText(/invalid input/i)).toBeInTheDocument();
  });
});

describe("useAutofillPending", () => {
  it("reports a waiting request and asks again when the app returns to the front", async () => {
    const { result } = renderHook(() => useAutofillPending());
    await waitFor(() => expect(fakeApi.autofillPending).toHaveBeenCalledTimes(1));
    expect(result.current[0]).toEqual({ kind: "none" });

    fakeApi.autofillPending.mockResolvedValue({ kind: "fill", request: web });
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(result.current[0]).toEqual({ kind: "fill", request: web }));
  });

  it("stays quiet when the phone cannot answer", async () => {
    fakeApi.autofillPending.mockRejectedValue("unavailable");
    const { result } = renderHook(() => useAutofillPending());
    await waitFor(() => expect(fakeApi.autofillPending).toHaveBeenCalled());
    expect(result.current[0]).toEqual({ kind: "none" });
  });
});
