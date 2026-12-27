import { describe, expect, it } from "vitest";

import { describeWebsite } from "./website";

describe("describeWebsite", () => {
  it("leaves out https, which is what everyone expects", () => {
    expect(describeWebsite("https://github.com/login")).toEqual({
      text: "github.com/login",
      canOpen: true,
      insecure: false,
      app: false,
    });
    expect(describeWebsite(" github.com ")).toMatchObject({ text: "github.com", canOpen: true, insecure: false });
  });

  it("points out plain http", () => {
    expect(describeWebsite("http://router.local")).toMatchObject({
      text: "http://router.local",
      canOpen: true,
      insecure: true,
    });
  });

  it.each(["http://localhost:3000", "http://app.localhost", "http://127.0.0.1:8080/admin", "http://[::1]/"])(
    "does not warn about %s, which never leaves this device",
    (address) => {
      expect(describeWebsite(address).insecure).toBe(false);
    },
  );

  it("names a remembered Android app, which is nothing to open", () => {
    expect(describeWebsite("androidapp://com.github.android")).toEqual({
      text: "com.github.android",
      canOpen: false,
      insecure: false,
      app: true,
    });
  });

  it.each(["javascript:alert(1)", "file:///etc/passwd", "ftp://example.com", "https://me:pw@example.com", "", "https://"])(
    "never offers to open %j",
    (address) => {
      expect(describeWebsite(address).canOpen).toBe(false);
    },
  );
});
