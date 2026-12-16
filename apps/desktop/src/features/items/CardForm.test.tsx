import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { CardItem } from "../../lib/ipc";
import { CardForm } from "./CardForm";

const card: CardItem = {
  type: "card",
  name: "Travel Visa",
  cardholder_name: "Alex Doe",
  number: "4111111111111111",
  exp_month: "09",
  exp_year: "2030",
  code: "123",
  pin: "4321",
  notes: "For trips",
  favorite: true,
  folder_id: "f1",
};

function renderForm(overrides: Partial<Parameters<typeof CardForm>[0]> = {}) {
  const props: Parameters<typeof CardForm>[0] = {
    id: null,
    item: null,
    onSave: vi.fn().mockResolvedValue(undefined),
    onCancel: vi.fn(),
    ...overrides,
  };
  render(<CardForm {...props} />);
  return props;
}

function fillCard() {
  fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: "Travel Visa" } });
  fireEvent.change(screen.getByLabelText("Cardholder name"), { target: { value: " Alex Doe " } });
  fireEvent.change(screen.getByLabelText("Card number"), { target: { value: "4111 1111 1111 1111" } });
  fireEvent.change(screen.getByLabelText("Expiry"), { target: { value: "9/30" } });
  fireEvent.change(screen.getByLabelText("CVV"), { target: { value: "123" } });
  fireEvent.change(screen.getByLabelText("PIN"), { target: { value: "4321" } });
}

describe("CardForm", () => {
  it("saves a new card with the expiry split into month and year", async () => {
    const props = renderForm();
    fillCard();
    fireEvent.click(screen.getByRole("button", { name: /create credit card/i }));

    await vi.waitFor(() =>
      expect(props.onSave).toHaveBeenCalledWith(null, {
        type: "card",
        name: "Travel Visa",
        cardholder_name: "Alex Doe",
        // Spaces are dropped by the Rust core when it saves.
        number: "4111 1111 1111 1111",
        exp_month: "09",
        exp_year: "2030",
        code: "123",
        pin: "4321",
        notes: "",
        favorite: false,
        folder_id: null,
      }),
    );
  });

  it("saves a card with only a title", async () => {
    const props = renderForm();
    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: "Spare" } });
    fireEvent.click(screen.getByRole("button", { name: /create credit card/i }));

    await vi.waitFor(() =>
      expect(props.onSave).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ type: "card", name: "Spare", number: "", exp_month: "", exp_year: "" }),
      ),
    );
  });

  it("fills in the fields of the card being edited", () => {
    renderForm({ id: "c1", item: card });

    expect(screen.getByLabelText(/^title/i)).toHaveValue("Travel Visa");
    expect(screen.getByLabelText("Cardholder name")).toHaveValue("Alex Doe");
    expect(screen.getByLabelText("Card number")).toHaveValue("4111 1111 1111 1111");
    expect(screen.getByLabelText("Expiry")).toHaveValue("09/30");
    expect(screen.getByLabelText("CVV")).toHaveValue("123");
    expect(screen.getByLabelText("PIN")).toHaveValue("4321");
    expect(screen.getByLabelText("Note")).toHaveValue("For trips");
    expect(screen.getByRole("button", { name: /remove from favorites/i })).toHaveAttribute("aria-pressed", "true");
  });

  it("saves changes to an existing card under its id and keeps its folder", async () => {
    const props = renderForm({ id: "c1", item: card, folders: [{ id: "f1", name: "Money" }] });
    expect(screen.getByLabelText("Folder")).toHaveValue("f1");

    fireEvent.change(screen.getByLabelText("Expiry"), { target: { value: "01/32" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await vi.waitFor(() =>
      expect(props.onSave).toHaveBeenCalledWith(
        "c1",
        expect.objectContaining({ exp_month: "01", exp_year: "2032", favorite: true, folder_id: "f1" }),
      ),
    );
  });

  it("files the card in the chosen folder and stars it", async () => {
    const props = renderForm({ folders: [{ id: "f2", name: "Home" }] });
    fillCard();
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "f2" } });
    fireEvent.click(screen.getByRole("button", { name: /add to favorites/i }));
    fireEvent.click(screen.getByRole("button", { name: /create credit card/i }));

    await vi.waitFor(() =>
      expect(props.onSave).toHaveBeenCalledWith(null, expect.objectContaining({ folder_id: "f2", favorite: true })),
    );
  });

  it("keeps the security code and PIN hidden until asked", () => {
    renderForm({ id: "c1", item: card });

    expect(screen.getByLabelText("CVV")).toHaveAttribute("type", "password");
    expect(screen.getByLabelText("PIN")).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: "Show cvv" }));
    expect(screen.getByLabelText("CVV")).toHaveAttribute("type", "text");
    // The PIN stays hidden.
    expect(screen.getByLabelText("PIN")).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: "Hide cvv" }));
    expect(screen.getByLabelText("CVV")).toHaveAttribute("type", "password");
  });

  it.each([
    ["Card number", "4111", /12 to 19 digits/i],
    ["Expiry", "13/30", /MM\/YY/],
    ["CVV", "12", /3 or 4 digits/i],
    ["PIN", "12", /4 to 12 digits/i],
  ])("explains a bad %s and does not save", async (label, value, message) => {
    const props = renderForm();
    fillCard();
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: /create credit card/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it("asks for a title", async () => {
    const props = renderForm();
    fireEvent.click(screen.getByRole("button", { name: /create credit card/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/give this item a title/i);
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it("shows the error when saving fails and lets the person try again", async () => {
    const onSave = vi.fn().mockRejectedValueOnce("vault is locked").mockResolvedValue(undefined);
    renderForm({ onSave });
    fillCard();
    fireEvent.click(screen.getByRole("button", { name: /create credit card/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/vault is locked/i);
    expect(screen.getByRole("button", { name: /create credit card/i })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: /create credit card/i }));
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
  });

  it("cancels without saving", () => {
    const props = renderForm();
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(props.onCancel).toHaveBeenCalled();
    expect(props.onSave).not.toHaveBeenCalled();
  });
});
