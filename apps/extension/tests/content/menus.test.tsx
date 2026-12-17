import { render, screen, waitFor } from "@testing-library/react";
import { browser } from "wxt/browser";

import { InlineMenu } from "../../src/content/InlineMenu";
import { SaveBar } from "../../src/content/SaveBar";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Answers the extension's messages the way the background would. */
function reply(answers: Record<string, unknown>) {
  (vi.spyOn(browser.runtime, "sendMessage") as unknown as import("vitest").Mock).mockImplementation(async (message: { type: string }) => ({ ok: true, data: answers[message.type] ?? null }));
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => vi.restoreAllMocks());

const entry = (over: object) => ({ id: "x", item_type: "login", name: "Item", subtitle: null, username: null, urls: [], favorite: false, folder_id: null, has_totp: false, expiry: null, updated_at: "", ...over });

describe("InlineMenu", () => {
  it("shows a login's picture of its site in the list under a field", async () => {
    reply({ menu_state: { state: "unlocked", kind: "login", host: "github.com", items: [entry({ id: "a", name: "GitHub", username: "alex", icon: PNG }), entry({ id: "b", name: "Other", username: "bo" })] } });
    const { container } = render(<InlineMenu />);
    await screen.findByText("GitHub");
    const pictures = container.querySelectorAll("img.mv-glyph-img");
    expect(pictures).toHaveLength(1);
    expect(pictures[0]).toHaveAttribute("src", PNG);
  });

  it("shows a card with its type icon", async () => {
    reply({ menu_state: { state: "unlocked", kind: "card", host: "shop.test", items: [entry({ id: "c", item_type: "card", name: "Visa", subtitle: "•••• 4821" })] } });
    const { container } = render(<InlineMenu />);
    await screen.findByText("Visa");
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("SaveBar", () => {
  it("shows the page's picture next to the question, so it is clear which site is being saved", async () => {
    reply({ bar_state: { mode: "save", host: "github.com", username: "alex", icon: PNG } });
    const { container } = render(<SaveBar />);
    await screen.findByText("Save this login?");
    expect(container.querySelector(".mv-bar-glyph img")).toHaveAttribute("src", PNG);
    expect(screen.getByText(/alex · github.com/)).toBeInTheDocument();
  });

  it("has no picture slot when the page gave none", async () => {
    reply({ bar_state: { mode: "update", host: "github.com", username: "alex", name: "GitHub" } });
    const { container } = render(<SaveBar />);
    await waitFor(() => expect(screen.getByText("Update password?")).toBeInTheDocument());
    expect(container.querySelector(".mv-bar-glyph")).toBeNull();
  });
});
