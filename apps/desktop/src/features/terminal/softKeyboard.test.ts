import { describe, expect, it, vi } from "vitest";

import { attachSoftKeyboardInput } from "./softKeyboard";

function setup() {
  const textarea = document.createElement("textarea");
  const send = vi.fn();
  const xterm = vi.fn();
  // xterm listens on the same element, later than the capture handler.
  textarea.addEventListener("beforeinput", xterm);
  const detach = attachSoftKeyboardInput(textarea, send);
  const fire = (init: InputEventInit) => {
    const event = new InputEvent("beforeinput", { bubbles: true, cancelable: true, ...init });
    textarea.dispatchEvent(event);
    return event;
  };
  return { send, xterm, fire, detach };
}

describe("attachSoftKeyboardInput", () => {
  it("sends typed text itself and keeps it out of the textarea and xterm", () => {
    const { send, xterm, fire } = setup();
    const event = fire({ inputType: "insertText", data: "t" });
    expect(send).toHaveBeenCalledWith("t");
    expect(event.defaultPrevented).toBe(true);
    expect(xterm).not.toHaveBeenCalled();
  });

  it("sends a whole word when the keyboard commits one", () => {
    const { send, fire } = setup();
    fire({ inputType: "insertText", data: "echo " });
    expect(send).toHaveBeenCalledWith("echo ");
  });

  it("leaves composition to xterm", () => {
    const { send, xterm, fire } = setup();
    fire({ inputType: "insertCompositionText", data: "he", isComposing: true });
    fire({ inputType: "insertText", data: "x", isComposing: true });
    expect(send).not.toHaveBeenCalled();
    expect(xterm).toHaveBeenCalledTimes(2);
  });

  it("ignores edits that carry no text", () => {
    const { send, xterm, fire } = setup();
    fire({ inputType: "deleteContentBackward" });
    fire({ inputType: "insertLineBreak" });
    fire({ inputType: "insertText", data: null });
    expect(send).not.toHaveBeenCalled();
    expect(xterm).toHaveBeenCalledTimes(3);
  });

  it("stops when detached", () => {
    const { send, xterm, fire, detach } = setup();
    detach();
    fire({ inputType: "insertText", data: "a" });
    expect(send).not.toHaveBeenCalled();
    expect(xterm).toHaveBeenCalledTimes(1);
  });
});
