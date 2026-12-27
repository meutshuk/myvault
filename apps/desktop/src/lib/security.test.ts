import { describe, expect, it } from "vitest";

import type { SecurityCheck, SecurityProblem } from "./ipc";
import { checkedLabel, problemAlert, problemReason, summarize } from "./security";

const NAMES: Record<string, string> = { a: "Streamly", b: "Parcel Shop", c: "Forum", d: "Printer" };
const nameOf = (id: string) => NAMES[id];
const reason = (problem: SecurityProblem) => problemReason(problem, nameOf);

describe("problemReason", () => {
  it("names the logins that share a password, but not a long list of them", () => {
    expect(reason({ kind: "reused", same_as: ["a"] })).toBe("Same password as Streamly");
    expect(reason({ kind: "reused", same_as: ["a", "b"] })).toBe("Same password as Streamly and Parcel Shop");
    expect(reason({ kind: "reused", same_as: ["a", "b", "c", "d"] })).toBe(
      "Same password as Streamly, Parcel Shop and 2 more",
    );
    expect(reason({ kind: "reused", same_as: ["gone"] })).toBe("Used for another login too");
  });

  it("says why a password is weak", () => {
    expect(reason({ kind: "weak", why: "short", length: 7 })).toBe("Only 7 characters");
    expect(reason({ kind: "weak", why: "short", length: 1 })).toBe("Only 1 character");
    expect(reason({ kind: "weak", why: "common" })).toBe("A common password");
    expect(reason({ kind: "weak", why: "guessable" })).toBe("Easy to guess");
  });

  it("shows the unprotected addresses", () => {
    expect(reason({ kind: "http", urls: ["http://a.example", "http://b.example"] })).toBe(
      "http://a.example, http://b.example",
    );
  });
});

describe("problemAlert", () => {
  it("is a sentence", () => {
    const alert = (problem: SecurityProblem, websites = 1) => problemAlert(problem, nameOf, websites);
    expect(alert({ kind: "leaked" })).toBe("This password was found in a known leak.");
    expect(alert({ kind: "reused", same_as: ["b"] })).toBe("Same password as Parcel Shop.");
    expect(alert({ kind: "weak", why: "short", length: 7 })).toBe("This password is weak. Only 7 characters.");
    expect(alert({ kind: "http", urls: ["http://a.example"] })).toMatch(/^This website is saved with http/);
    expect(alert({ kind: "http", urls: ["http://a.example"] }, 2)).toMatch(/^A website is saved with http/);
  });
});

describe("summarize", () => {
  const check = (problems: SecurityCheck["problems"]): SecurityCheck => ({
    checked: 9,
    problems,
    ignored: 0,
    leak_check: null,
  });

  it("counts a login once, and leaves out what is only advice", () => {
    expect(
      summarize(
        check({
          a: [{ kind: "reused", same_as: ["b"] }, { kind: "weak", why: "common" }],
          b: [{ kind: "reused", same_as: ["a"] }],
          c: [{ kind: "http", urls: ["http://c.example"] }, { kind: "code" }],
          d: [{ kind: "code" }],
        }),
      ),
    ).toEqual({ atRisk: 3, text: "2 reused, 1 weak, 1 on an unprotected website" });
    expect(summarize(check({}))).toEqual({ atRisk: 0, text: "" });
  });
});

it("says how many logins were checked", () => {
  expect(checkedLabel(0)).toBe("No logins to check yet");
  expect(checkedLabel(1)).toBe("1 login checked on this device");
  expect(checkedLabel(7)).toBe("7 logins checked on this device");
});
