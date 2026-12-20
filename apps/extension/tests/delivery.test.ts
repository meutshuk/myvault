import { contentScriptFile, createDelivery } from "../src/background/delivery";

const manifest = (scripts?: { js?: string[] }[]) => ({ getManifest: () => ({ content_scripts: scripts }) });

function api(over: { send?: () => Promise<unknown>; run?: () => Promise<unknown>; scripts?: { js?: string[] }[] } = {}) {
  const sendMessage = vi.fn(over.send ?? (async () => undefined));
  const executeScript = vi.fn(over.run ?? (async () => []));
  return {
    sendMessage,
    executeScript,
    api: {
      tabs: { sendMessage },
      scripting: { executeScript },
      runtime: manifest(over.scripts ?? [{ js: ["content-scripts/content.js"] }]),
    },
  };
}

describe("deliver", () => {
  it("sends to the one frame and says it arrived", async () => {
    const { api: fake, sendMessage } = api();
    expect(await createDelivery(fake).deliver(7, 3, { type: "hide_menu" })).toBe(true);
    expect(sendMessage).toHaveBeenCalledWith(7, { type: "hide_menu" }, { frameId: 3 });
  });

  it("says so when nothing in the page is listening, instead of pretending", async () => {
    const { api: fake } = api({ send: async () => Promise.reject(new Error("Could not establish connection. Receiving end does not exist.")) });
    expect(await createDelivery(fake).deliver(7, 0, { type: "hide_menu" })).toBe(false);
  });
});

describe("inject", () => {
  it("runs the content script from the manifest in the top frame only", async () => {
    const { api: fake, executeScript } = api();
    expect(await createDelivery(fake).inject(7)).toBe(true);
    expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 7, frameIds: [0] }, files: ["content-scripts/content.js"] });
  });

  it("says no when the browser refuses (no access to that tab)", async () => {
    const { api: fake } = api({ run: async () => Promise.reject(new Error("Missing host permission for the tab")) });
    expect(await createDelivery(fake).inject(7)).toBe(false);
  });

  it("says no when the manifest names no content script", async () => {
    const { api: fake, executeScript } = api({ scripts: [] });
    expect(await createDelivery(fake).inject(7)).toBe(false);
    expect(executeScript).not.toHaveBeenCalled();
  });
});

describe("contentScriptFile", () => {
  it("skips an entry without scripts and takes the first one that has them", () => {
    expect(contentScriptFile({ runtime: manifest([{ js: [] }, { js: ["a.js", "b.js"] }]) })).toBe("a.js");
    expect(contentScriptFile({ runtime: manifest(undefined) })).toBeNull();
  });
});
