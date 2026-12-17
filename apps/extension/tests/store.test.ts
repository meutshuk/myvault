import { ItemStore, type ItemRecord } from "../src/background/store";
import { resetBrowser } from "./helpers";

const record = (id: string, patch: Partial<ItemRecord> = {}): ItemRecord => ({
  id,
  item_type: "login",
  ciphertext: "Y2lwaGVy",
  nonce: "bm9uY2U=",
  version: 1,
  deleted: false,
  updated_at: "2026-12-01T00:00:00Z",
  dirty: 0,
  ...patch,
});

beforeEach(() => resetBrowser());

describe("ItemStore", () => {
  it("keeps items between opens, like the next time the browser starts", async () => {
    await new ItemStore("same").put(record("a"));
    expect((await new ItemStore("same").get("a"))?.id).toBe("a");
  });

  it("finds only the items with changes waiting to be sent", async () => {
    const store = new ItemStore("dirty-test");
    await store.put(record("clean"));
    await store.put(record("waiting", { dirty: 1 }));
    expect((await store.dirty()).map((r) => r.id)).toEqual(["waiting"]);
  });

  it("remembers the sync cursor, and clear removes items and cursor", async () => {
    const store = new ItemStore("cursor-test");
    expect(await store.cursor()).toBeNull();
    await store.setCursor("2026-12-01T00:00:01Z");
    await store.put(record("a"));
    expect(await store.cursor()).toBe("2026-12-01T00:00:01Z");

    await store.clear();
    expect(await store.all()).toEqual([]);
    expect(await store.cursor()).toBeNull();
  });
});
