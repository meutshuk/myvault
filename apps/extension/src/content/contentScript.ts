import { setupAutofill } from "./autofill";
import { checkAndPromptPendingLogin, setupAutosave } from "./autosave";

function init() {
  setupAutofill();
  setupAutosave();
  void checkAndPromptPendingLogin();

  // Watch for dynamically loaded SPAs or modals
  const observer = new MutationObserver(() => {
    setupAutofill();
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
