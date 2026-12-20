// Copies text from inside a web page. The person has just clicked our icon in this page, which
// is what lets the browser allow it. Nothing is cleared afterwards, like everywhere else in the
// extension (see docs/SECURITY_MODEL.md).

/** Tries the clipboard API, then the old copy command. False if the browser refused both. */
export async function copyToClipboard(doc: Document, text: string): Promise<boolean> {
  try {
    await doc.defaultView?.navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fall through to the copy command.
  }
  const previous = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  // The box lives in a closed shadow root, so the page's scripts cannot read it.
  const host = doc.createElement("div");
  host.style.cssText = "all:initial;position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;";
  const box = doc.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  host.attachShadow({ mode: "closed" }).append(box);
  doc.documentElement.append(host);
  try {
    box.select();
    return doc.execCommand("copy");
  } catch {
    return false;
  } finally {
    host.remove();
    previous?.focus({ preventScroll: true });
  }
}
