import { cleanHints, registrableDomain, siteNameFor } from "../src/background/siteName";

describe("registrableDomain", () => {
  it("drops subdomains, and understands multi-part suffixes", () => {
    expect(registrableDomain("accounts.google.com")).toBe("google.com");
    expect(registrableDomain("console.aws.amazon.com")).toBe("amazon.com");
    expect(registrableDomain("login.example.co.uk")).toBe("example.co.uk");
  });

  it("leaves a host that has no registrable domain alone", () => {
    expect(registrableDomain("localhost")).toBe("localhost");
    expect(registrableDomain("127.0.0.1")).toBe("127.0.0.1");
  });
});

describe("siteNameFor", () => {
  it("is the plain domain when the page says nothing, never a URL or a subdomain", () => {
    expect(siteNameFor("https://www.github.com/login?return_to=%2F")).toBe("github.com");
    expect(siteNameFor("https://accounts.google.com")).toBe("google.com");
    expect(siteNameFor("https://login.example.co.uk/x")).toBe("example.co.uk");
    expect(siteNameFor("shop.example.test")).toBe("example.test");
  });

  it("uses an address or localhost as it is", () => {
    expect(siteNameFor("http://127.0.0.1:8766/login")).toBe("127.0.0.1");
    expect(siteNameFor("http://localhost:3000/")).toBe("localhost");
  });

  it("uses the name the site gives itself", () => {
    expect(siteNameFor("https://github.com", { site_name: "GitHub" })).toBe("GitHub");
    expect(siteNameFor("https://console.aws.amazon.com", { site_name: "  Amazon   Web Services " })).toBe("Amazon Web Services");
  });

  it("ignores a site name that is a page, too long, or a URL", () => {
    expect(siteNameFor("https://acme.test", { site_name: "Sign in" })).toBe("acme.test");
    expect(siteNameFor("https://acme.test", { site_name: "Login" })).toBe("acme.test");
    expect(siteNameFor("https://acme.test", { site_name: "x".repeat(41) })).toBe("acme.test");
    expect(siteNameFor("https://acme.test", { site_name: "https://acme.test/home" })).toBe("acme.test");
  });

  it("finds the site's own name in the title when it is spelled with capitals", () => {
    expect(siteNameFor("https://github.com/login", { title: "Sign in to GitHub · GitHub" })).toBe("GitHub");
    expect(siteNameFor("https://www.amazon.com/ap/signin", { title: "Amazon Sign-In" })).toBe("Amazon");
    expect(siteNameFor("https://dropbox.com/login", { title: "Login - Dropbox" })).toBe("Dropbox");
  });

  it("does not take a title for a brand when it just repeats the host or has no spelling to trust", () => {
    expect(siteNameFor("https://github.com/login", { title: "github.com" })).toBe("github.com");
    expect(siteNameFor("https://github.com/login", { title: "GITHUB LOGIN" })).toBe("github.com");
    expect(siteNameFor("https://github.com/login", { title: "Welcome back" })).toBe("github.com");
  });

  it("prefers what the site declares over the title", () => {
    expect(siteNameFor("https://github.com", { site_name: "GitHub, Inc.", title: "Sign in to GitHub" })).toBe("GitHub, Inc.");
  });

  it("copes with an address it cannot parse", () => {
    expect(siteNameFor("not a url at all")).toBe("not a url at all");
  });
});

describe("cleanHints", () => {
  it("keeps short plain text and drops everything else, since a page wrote it", () => {
    expect(cleanHints({ site_name: "  GitHub ", title: "A\n\n  title", extra: "x" })).toEqual({ site_name: "GitHub", title: "A title" });
    expect(cleanHints({ site_name: 5, title: { a: 1 } })).toEqual({});
    expect(cleanHints(null)).toEqual({});
    expect(cleanHints("GitHub")).toEqual({});
  });

  it("caps how long a hint can be", () => {
    expect(cleanHints({ title: "t".repeat(500) }).title).toHaveLength(120);
  });
});
