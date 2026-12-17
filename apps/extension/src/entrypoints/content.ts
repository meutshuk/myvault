export default defineContentScript({
  matches: ["<all_urls>"],
  runAt: "document_idle",
  main() {
    // Field detection and filling arrive in Phase 6D. Content scripts hold no keys.
  },
});
