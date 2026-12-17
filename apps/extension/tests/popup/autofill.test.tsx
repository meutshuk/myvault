import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Mock } from "vitest";
import { browser } from "wxt/browser";

import { autofillActiveTab, injectIntoActiveTab, suggestedSiteName } from "../../src/popup/activeTab";
import { AutofillNotice } from "../../src/popup/autofill";
import { IpcError } from "../../src/popup/ipc";

const has = vi.fn();
const request = vi.fn();
const inject = vi.fn();
vi.mock("../../src/background/delivery", () => ({ createDelivery: () => ({ deliver: vi.fn(), inject: (tabId: number) => inject(tabId) }) }));
vi.mock("../../src/popup/siteAccess", () => ({
  hasHostAccess: () => has(),
  requestHostAccess: () => request(),
}));

// `tabs.query` is overloaded (callback and promise), which the mock typing cannot follow.
const openTabs = (tabs: { id?: number; url?: string }[]) => (vi.spyOn(browser.tabs, "query") as unknown as Mock).mockResolvedValue(tabs);

describe("autofillActiveTab", () => {
  beforeEach(() => {
    openTabs([{ id: 5 }]);
  });
  afterEach(() => vi.restoreAllMocks());

  it("fills the open tab and closes the popup when it worked", async () => {
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    const post = vi.fn(async () => null);
    expect(await autofillActiveTab(post, "item-1")).toEqual({ ok: true });
    expect(post).toHaveBeenCalledWith({ type: "autofill_tab", itemId: "item-1", tabId: 5 });
    expect(close).toHaveBeenCalled();
  });

  it("keeps the popup open and says the page could not be reached", async () => {
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    const post = vi.fn(async () => Promise.reject(new IpcError("no_content_script")));
    expect(await autofillActiveTab(post, "item-1")).toEqual({ ok: false, reason: "unreachable" });
    expect(close).not.toHaveBeenCalled();
  });

  it("tells a locked vault from any other failure", async () => {
    expect(await autofillActiveTab(async () => Promise.reject(new IpcError("locked")), "i")).toEqual({ ok: false, reason: "locked" });
    expect(await autofillActiveTab(async () => Promise.reject(new IpcError("forbidden")), "i")).toEqual({ ok: false, reason: "failed" });
    expect(await autofillActiveTab(async () => Promise.reject(new Error("boom")), "i")).toEqual({ ok: false, reason: "failed" });
  });

  it("fails without asking the background when there is no tab to fill", async () => {
    openTabs([]);
    const post = vi.fn();
    expect(await autofillActiveTab(post, "i")).toEqual({ ok: false, reason: "failed" });
    expect(post).not.toHaveBeenCalled();
  });
});

describe("injectIntoActiveTab", () => {
  beforeEach(() => inject.mockReset().mockResolvedValue(true));
  afterEach(() => vi.restoreAllMocks());

  it("puts our script into the open web page", async () => {
    openTabs([{ id: 5, url: "https://shop.example.test/login" }]);
    expect(await injectIntoActiveTab()).toBe(true);
    expect(inject).toHaveBeenCalledWith(5);
  });

  it("leaves browser pages and extension pages alone, and tabs it cannot read", async () => {
    for (const tab of [{ id: 5, url: "about:addons" }, { id: 5, url: "moz-extension://x/popup.html" }, { id: 5 }, { url: "https://a.test/" }]) {
      openTabs([tab]);
      expect(await injectIntoActiveTab()).toBe(false);
    }
    openTabs([]);
    expect(await injectIntoActiveTab()).toBe(false);
    expect(inject).not.toHaveBeenCalled();
  });

  it("says no when the browser refuses", async () => {
    openTabs([{ id: 5, url: "https://shop.example.test/" }]);
    inject.mockResolvedValue(false);
    expect(await injectIntoActiveTab()).toBe(false);
  });
});

describe("suggestedSiteName", () => {
  afterEach(() => vi.restoreAllMocks());
  const ask = (reply: unknown) => (vi.spyOn(browser.tabs, "sendMessage") as unknown as Mock).mockImplementation(async () => (reply instanceof Error ? Promise.reject(reply) : reply));

  it("uses the site name the page's own script reports", async () => {
    (vi.spyOn(browser.tabs, "query") as unknown as Mock).mockResolvedValue([{ id: 5, title: "Sign in" }]);
    ask({ site_name: "GitHub" });
    expect(await suggestedSiteName("https://github.com/login")).toBe("GitHub");
  });

  it("falls back to the tab's title, then the domain, when the page has no script to ask", async () => {
    (vi.spyOn(browser.tabs, "query") as unknown as Mock).mockResolvedValue([{ id: 5, title: "Sign in to GitHub" }]);
    ask(new Error("Could not establish connection. Receiving end does not exist."));
    expect(await suggestedSiteName("https://github.com/login")).toBe("GitHub");

    (vi.spyOn(browser.tabs, "query") as unknown as Mock).mockResolvedValue([{ id: 5, title: "Welcome" }]);
    expect(await suggestedSiteName("https://github.com/login")).toBe("github.com");
  });

  it("is just the domain when there is no tab at all", async () => {
    (vi.spyOn(browser.tabs, "query") as unknown as Mock).mockRejectedValue(new Error("no tabs"));
    expect(await suggestedSiteName("https://www.amazon.com/ap/signin")).toBe("amazon.com");
  });
});

describe("AutofillNotice", () => {
  beforeEach(() => {
    has.mockReset().mockResolvedValue(false);
    request.mockReset().mockResolvedValue(true);
  });

  it("shows nothing when nothing failed", () => {
    render(<AutofillNotice failure={null} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("for an unreachable page, explains it and offers to allow websites (Firefox)", async () => {
    render(<AutofillNotice failure="unreachable" />);
    expect(screen.getByRole("alert")).toHaveTextContent(/can't reach this page/i);
    fireEvent.click(await screen.findByRole("button", { name: "Allow on all sites" }));
    await waitFor(() => expect(request).toHaveBeenCalled());
  });

  it("does not offer site access for a locked vault or a plain failure", () => {
    const { rerender } = render(<AutofillNotice failure="locked" />);
    expect(screen.getByRole("alert")).toHaveTextContent(/locked/i);
    rerender(<AutofillNotice failure="failed" />);
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn't fill/i);
    expect(screen.queryByRole("button", { name: "Allow on all sites" })).not.toBeInTheDocument();
  });
});
