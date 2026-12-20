import { anyUrlMatches, urlMatches } from "../src/background/match";

describe("urlMatches", () => {
  it("matches the same site, subdomains and paths", () => {
    expect(urlMatches("https://amazon.com", "https://console.aws.amazon.com/home")).toBe(true);
    expect(urlMatches("https://www.example.co.uk/login", "https://example.co.uk/")).toBe(true);
    expect(urlMatches("example.com", "https://example.com/a?b=1")).toBe(true); // saved without a scheme
  });

  it("does not match look-alikes or other sites", () => {
    expect(urlMatches("https://amazon.com", "https://amazon.com.evil.test/")).toBe(false);
    expect(urlMatches("https://amazon.com", "https://notamazon.com/")).toBe(false);
    expect(urlMatches("https://amazon.com", "https://evil.test/?u=amazon.com")).toBe(false);
    expect(urlMatches("https://amazon.com", "https://amazon.org/")).toBe(false);
  });

  it("treats sites on a shared suffix as different sites", () => {
    expect(urlMatches("https://alice.github.io", "https://mallory.github.io/")).toBe(false);
    expect(urlMatches("https://alice.github.io", "https://alice.github.io/x")).toBe(true);
  });

  it("never offers an https login to a plain http page", () => {
    expect(urlMatches("https://example.com", "http://example.com/")).toBe(false);
    expect(urlMatches("http://example.com", "https://example.com/")).toBe(true);
  });

  it("compares the whole host for IP addresses and localhost", () => {
    expect(urlMatches("http://localhost:3000", "http://localhost:8080/")).toBe(true);
    expect(urlMatches("http://192.168.1.1", "http://192.168.1.1/admin")).toBe(true);
    expect(urlMatches("http://192.168.1.1", "http://192.168.1.2/")).toBe(false);
  });

  it("ignores things that are not web pages", () => {
    expect(urlMatches("https://example.com", "javascript:alert(1)")).toBe(false);
    expect(urlMatches("https://example.com", "file:///etc/passwd")).toBe(false);
    expect(urlMatches("https://example.com", "chrome-extension://abc/popup.html")).toBe(false);
    expect(urlMatches("", "https://example.com")).toBe(false);
  });

  it("supports stricter modes", () => {
    expect(urlMatches("https://a.example.com", "https://b.example.com", "host")).toBe(false);
    expect(urlMatches("https://a.example.com", "https://a.example.com/x", "host")).toBe(true);
    expect(urlMatches("https://a.example.com/login", "https://a.example.com/login", "exact")).toBe(true);
    expect(urlMatches("https://a.example.com/login", "https://a.example.com/other", "exact")).toBe(false);
  });

  it("matches when any saved address matches", () => {
    expect(anyUrlMatches(["https://one.test", "https://two.test"], "https://www.two.test/")).toBe(true);
    expect(anyUrlMatches([], "https://two.test/")).toBe(false);
  });
});
