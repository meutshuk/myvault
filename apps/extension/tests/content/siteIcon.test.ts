import { iconCandidates, readSiteIcon, type IconEnv } from "../../src/content/siteIcon";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** A document that thinks it is at `url`, so same-origin checks are real. */
function page(head: string, url = "https://app.example.test/login"): Document {
  const doc = document.implementation.createHTMLDocument("t");
  doc.head.insertAdjacentHTML("beforeend", `<base href="${url}">${head}`);
  return doc;
}

describe("iconCandidates", () => {
  it("lists the page's own icons, then /favicon.ico", () => {
    const doc = page('<link rel="icon" href="/static/icon-32.png" sizes="32x32">');
    expect(iconCandidates(doc)).toEqual(["https://app.example.test/static/icon-32.png", "https://app.example.test/favicon.ico"]);
  });

  it("prefers the size nearest 32 from above, then bigger, then smaller, scalable ones last", () => {
    const doc = page(`
      <link rel="icon" href="/a.svg" type="image/svg+xml">
      <link rel="icon" href="/16.png" sizes="16x16">
      <link rel="icon" href="/180.png" sizes="180x180">
      <link rel="shortcut icon" href="/48.png" sizes="48x48">
      <link rel="icon" href="/32.png" sizes="16x16 32x32">`);
    expect(iconCandidates(doc).slice(0, 5)).toEqual(["/32.png", "/48.png", "/180.png", "/16.png", "/a.svg"].map((p) => `https://app.example.test${p}`));
  });

  it("understands apple touch icons and ignores other links", () => {
    const doc = page('<link rel="apple-touch-icon" href="/touch.png" sizes="180x180"><link rel="stylesheet" href="/x.css"><link rel="mask-icon" href="/m.svg">');
    expect(iconCandidates(doc)).toEqual(["https://app.example.test/touch.png", "https://app.example.test/favicon.ico"]);
  });

  it("never lists another origin, so no one else is told about the visit", () => {
    const doc = page('<link rel="icon" href="https://cdn.example.net/i.png"><link rel="icon" href="//cdn.example.net/j.png"><link rel="icon" href="data:image/png;base64,AAAA">');
    expect(iconCandidates(doc)).toEqual(["https://app.example.test/favicon.ico"]);
  });

  it("is empty for a page with no web origin", () => {
    expect(iconCandidates(page("", "about:blank"))).toEqual([]);
  });
});

describe("readSiteIcon", () => {
  const blob = (size = 100) => new Blob([new Uint8Array(size)]);
  const env = (over: Partial<IconEnv> = {}): IconEnv => ({
    fetchImage: vi.fn(async () => blob()),
    render: vi.fn(async () => PNG),
    ...over,
  });

  it("fetches the best icon and draws it at 32x32", async () => {
    const e = env();
    expect(await readSiteIcon(page('<link rel="icon" href="/i.png" sizes="32x32">'), e)).toBe(PNG);
    expect(e.fetchImage).toHaveBeenCalledWith("https://app.example.test/i.png");
    expect(e.render).toHaveBeenCalledWith(expect.any(Blob), 32);
  });

  it("moves on to the next candidate when one is missing or cannot be decoded", async () => {
    const e = env({
      fetchImage: vi.fn(async (url: string) => (url.endsWith("/missing.png") ? null : blob())),
      render: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(PNG),
    });
    const doc = page('<link rel="icon" href="/missing.png" sizes="32x32"><link rel="icon" href="/odd.webp" sizes="48x48">');
    expect(await readSiteIcon(doc, e)).toBe(PNG);
    expect(e.fetchImage).toHaveBeenCalledTimes(3); // missing.png, odd.webp (render fails), then /favicon.ico
  });

  it("skips a file that is empty or far too big", async () => {
    const huge = env({ fetchImage: vi.fn(async () => blob(300 * 1024)) });
    expect(await readSiteIcon(page(""), huge)).toBeNull();
    expect(huge.render).not.toHaveBeenCalled();
    const empty = env({ fetchImage: vi.fn(async () => blob(0)) });
    expect(await readSiteIcon(page(""), empty)).toBeNull();
  });

  it("never returns something the vault would refuse", async () => {
    expect(await readSiteIcon(page(""), env({ render: vi.fn(async () => "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=") }))).toBeNull();
  });

  it("gives up quietly when everything throws, and tries only a few", async () => {
    const e = env({ fetchImage: vi.fn(async () => { throw new Error("network"); }) });
    const links = Array.from({ length: 10 }, (_, i) => `<link rel="icon" href="/${i}.png">`).join("");
    expect(await readSiteIcon(page(links), e)).toBeNull();
    expect(e.fetchImage).toHaveBeenCalledTimes(4);
  });
});
