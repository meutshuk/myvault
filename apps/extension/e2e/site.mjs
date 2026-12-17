// Plain pages for the tests to sign in on. Not the extension's concern: they are what a website is.
import { createServer } from "node:http";

// A small blue square: the site's own icon, served from its own origin as a real site would.
const ICON = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAGUlEQVR4nGOQz3/9nxLMMGrAqAGjBgwXAwCBLngfwRd2zQAAAABJRU5ErkJggg==", "base64");
const page = (body) => `<!doctype html><meta charset="utf-8"><title>Fixture</title><meta property="og:site_name" content="Fixture Co"><link rel="icon" type="image/png" sizes="16x16" href="/icon.png">${body}`;
const LOGIN = page(`
  <h1>Sign in</h1>
  <form method="post" action="/done">
    <label>Email <input name="email" type="email" autocomplete="username"></label>
    <label>Password <input name="pw" type="password" autocomplete="current-password"></label>
    <button type="submit">Sign in</button>
  </form>`);
const CARD = page(`
  <h1>Checkout</h1>
  <form onsubmit="return false">
    <input name="cardnumber" autocomplete="cc-number">
    <input name="cc-name" autocomplete="cc-name">
    <input name="exp" autocomplete="cc-exp" placeholder="MM / YY">
    <input name="cvc" autocomplete="cc-csc">
  </form>`);
const HOSTILE = page(`
  <h1>Not a bank</h1>
  <form method="post" action="/done">
    <input name="email" autocomplete="username">
    <input name="pw" type="password" style="position:absolute;left:-9999px">
    <input name="pw2" type="password" style="display:none">
  </form>`);

export function startSite(port) {
  const server = createServer((request, response) => {
    const path = request.url?.split("?")[0];
    if (path === "/icon.png") {
      response.setHeader("content-type", "image/png");
      return void response.end(ICON);
    }
    response.setHeader("content-type", "text/html; charset=utf-8");
    if (path === "/login") return void response.end(LOGIN);
    if (path === "/card") return void response.end(CARD);
    if (path === "/hostile") return void response.end(HOSTILE);
    if (path === "/done") return void response.end(page("<h1>Welcome back</h1>"));
    response.statusCode = 404;
    response.end(page("not found"));
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await startSite(Number(process.argv[2] ?? 8766));
}
