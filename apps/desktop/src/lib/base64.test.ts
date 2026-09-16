import { decodeBase64, encodeBase64 } from "./base64";

describe("base64 helpers", () => {
  it("roundtrips arbitrary bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 127, 128, 200, 255]);
    expect(Array.from(decodeBase64(encodeBase64(bytes)))).toEqual(Array.from(bytes));
  });

  it("roundtrips utf-8 terminal output", () => {
    const bytes = new TextEncoder().encode("hello \u2500 world \u2713\n");
    expect(new TextDecoder().decode(decodeBase64(encodeBase64(bytes)))).toBe(
      "hello \u2500 world \u2713\n",
    );
  });

  it("roundtrips a payload larger than the chunk size", () => {
    const bytes = new Uint8Array(0x8000 * 2 + 17).fill(7);
    const decoded = decodeBase64(encodeBase64(bytes));
    expect(decoded.length).toBe(bytes.length);
    expect(decoded[decoded.length - 1]).toBe(7);
  });
});
