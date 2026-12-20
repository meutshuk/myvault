/**
 * Android's soft keyboard and xterm.js do not agree about plain typing. Each key arrives as a
 * `keydown` with keyCode 229, then `beforeinput` and `input` with the character, and the
 * hidden textarea's value keeps growing ("t", "tm", "tmp"). xterm sends the character and
 * then a diff of that growing text, so letters come out doubled or dropped ("ls /tmmpmpp").
 *
 * This takes plain typed text itself: it sends the characters and stops the textarea from
 * ever receiving them, so xterm finds nothing to diff. Composition (predictive text, swipe
 * typing) and every other kind of edit are left to xterm, which handles them.
 */
export function attachSoftKeyboardInput(textarea: HTMLTextAreaElement, send: (text: string) => void): () => void {
  const onBeforeInput = (event: Event) => {
    const input = event as InputEvent;
    if (input.isComposing || input.inputType !== "insertText" || !input.data) return;
    input.preventDefault();
    input.stopImmediatePropagation();
    send(input.data);
  };
  // Capture phase, so this runs before xterm's own listeners on the same element.
  textarea.addEventListener("beforeinput", onBeforeInput, true);
  return () => textarea.removeEventListener("beforeinput", onBeforeInput, true);
}
