import { readSiteHints } from "../../src/content/siteHints";

function page(head: string, title = ""): Document {
  const doc = document.implementation.createHTMLDocument(title);
  doc.head.insertAdjacentHTML("beforeend", head);
  return doc;
}

describe("readSiteHints", () => {
  it("reads the site name the page declares, and its title", () => {
    expect(readSiteHints(page('<meta property="og:site_name" content="GitHub">', "Sign in to GitHub"))).toEqual({ site_name: "GitHub", title: "Sign in to GitHub" });
  });

  it("falls back through the other names a page may give", () => {
    expect(readSiteHints(page('<meta name="application-name" content="Acme">')).site_name).toBe("Acme");
    expect(readSiteHints(page('<meta name="apple-mobile-web-app-title" content="Acme App">')).site_name).toBe("Acme App");
  });

  it("prefers og:site_name when a page gives several", () => {
    const doc = page('<meta name="application-name" content="Other"><meta property="og:site_name" content="First">');
    expect(readSiteHints(doc).site_name).toBe("First");
  });

  it("skips an empty tag and says nothing for a bare page", () => {
    expect(readSiteHints(page('<meta property="og:site_name" content="  ">', ""))).toEqual({});
  });

  it("cuts long text, since a page can send anything", () => {
    const hints = readSiteHints(page(`<meta property="og:site_name" content="${"s".repeat(500)}">`, "t".repeat(500)));
    expect(hints.site_name).toHaveLength(120);
    expect(hints.title).toHaveLength(120);
  });
});
