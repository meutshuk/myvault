import { copyToClipboard } from "../../src/content/clipboard";

type Clipboard = { writeText: (text: string) => Promise<void> };
const setClipboard = (clipboard: Clipboard | undefined) => Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: clipboard });
const setExec = (impl: ((command: string) => boolean) | undefined) => Object.defineProperty(document, "execCommand", { configurable: true, value: impl });

afterEach(() => {
  setClipboard(undefined);
  setExec(undefined);
  document.body.innerHTML = "";
  document.documentElement.querySelectorAll("div").forEach((el) => el.remove());
});

describe("copyToClipboard", () => {
  it("uses the clipboard API when the browser allows it", async () => {
    const writeText = vi.fn(async () => {});
    setClipboard({ writeText });
    const exec = vi.fn(() => true);
    setExec(exec);
    expect(await copyToClipboard(document, "s3cret-value")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("s3cret-value");
    expect(exec).not.toHaveBeenCalled();
  });

  it("falls back to the copy command, with a box the page cannot reach, and tidies up after", async () => {
    setClipboard({ writeText: vi.fn(async () => Promise.reject(new Error("denied"))) });
    let seenInDom = "";
    setExec((command) => {
      // While copying, the text sits in a box outside the page's reach: nothing in the light DOM holds it.
      seenInDom = document.documentElement.innerHTML;
      return command === "copy";
    });
    document.body.innerHTML = '<input id="pw">';
    const field = document.querySelector<HTMLInputElement>("#pw")!;
    field.focus();

    expect(await copyToClipboard(document, "s3cret-value")).toBe(true);
    expect(seenInDom).not.toContain("s3cret-value");
    expect(document.documentElement.children).toHaveLength(2); // head and body only: the box is gone
    expect(document.activeElement).toBe(field);
  });

  it("says no when both ways are refused, and still tidies up", async () => {
    setClipboard(undefined);
    setExec(() => {
      throw new Error("not allowed");
    });
    expect(await copyToClipboard(document, "s3cret-value")).toBe(false);
    expect(document.documentElement.children).toHaveLength(2);
    setExec(() => false);
    expect(await copyToClipboard(document, "s3cret-value")).toBe(false);
  });
});
