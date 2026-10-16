import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Popup } from "../src/popup/Popup";

describe("Extension Popup", () => {
  beforeEach(() => {
    // Setup chrome API mocks
    globalThis.chrome = {
      runtime: {
        sendMessage: vi.fn((msg, cb) => {
          if (msg.type === "GET_STATUS") {
            cb?.({
              ok: true,
              data: {
                unlocked: false,
                email: "user@example.com",
                serverUrl: "http://127.0.0.1:8000",
                itemCount: 0,
              },
            });
          }
        }),
      },
      tabs: {
        query: vi.fn((_q, cb) => {
          cb?.([{ id: 1, url: "https://github.com/login" }]);
        }),
      },
      scripting: {
        executeScript: vi.fn(),
      },
    } as unknown as typeof chrome;
  });

  it("renders unlock form when locked and populates remembered email", async () => {
    render(<Popup />);

    expect(screen.getByText("MyVault")).toBeInTheDocument();
    expect(screen.getByLabelText(/account email/i)).toHaveValue("user@example.com");
    expect(screen.getByLabelText(/master password/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /unlock vault/i })).toBeInTheDocument();
  });

  it("triggers UNLOCK message on form submit", async () => {
    render(<Popup />);

    fireEvent.change(screen.getByLabelText(/master password/i), {
      target: { value: "mypassword123" },
    });

    fireEvent.click(screen.getByRole("button", { name: /unlock vault/i }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "UNLOCK",
        email: "user@example.com",
        masterPassword: "mypassword123",
      })
    );
  });
});
