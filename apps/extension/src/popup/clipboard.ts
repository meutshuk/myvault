/** Copies text. The extension does not clear the clipboard afterwards (a deliberate choice,
 *  see docs/SECURITY_MODEL.md, "Browser extension"). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
