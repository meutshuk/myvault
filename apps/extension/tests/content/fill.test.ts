import { detectForms } from "../../src/content/detect";
import { fillCard, fillLogin, fillOtp, setValue } from "../../src/content/fill";

const visible = { isVisible: () => true };
function form(html: string) {
  document.body.innerHTML = html;
  return detectForms(document.body, visible)[0]!;
}

describe("setValue", () => {
  it("sets the value and fires input and change, like typing", () => {
    document.body.innerHTML = '<input id="a">';
    const el = document.querySelector("input")!;
    const events: string[] = [];
    for (const type of ["input", "change", "keyup"]) el.addEventListener(type, () => events.push(type));
    setValue(el, "hello");
    expect(el.value).toBe("hello");
    expect(events).toEqual(["input", "change", "keyup"]);
  });

  it("gets past a page that replaced the value property", () => {
    document.body.innerHTML = '<input id="a">';
    const el = document.querySelector("input")!;
    let tracked = "";
    // A framework-style tracker on the instance, which a plain assignment would skip.
    Object.defineProperty(el, "value", { configurable: true, get: () => tracked, set: (v: string) => void (tracked = `tracked:${v}`) });
    let seen = "";
    el.addEventListener("input", () => (seen = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.get!.call(el)));
    setValue(el, "x");
    expect(seen).toBe("x");
  });
});

describe("fillLogin", () => {
  it("fills username and password", () => {
    const group = form('<form><input name="email" type="email"><input type="password"></form>');
    expect(fillLogin(group, { username: "alex", password: "pw" })).toEqual({ username: true, password: true });
    expect(document.querySelector<HTMLInputElement>('input[type="email"]')!.value).toBe("alex");
    expect(document.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe("pw");
  });

  it("fills only the username on the first step of a two-step sign-in", () => {
    const group = form('<form><input name="username"></form>');
    expect(fillLogin(group, { username: "alex", password: "pw" })).toEqual({ username: true, password: false });
  });

  it("fills only the password on the second step", () => {
    const group = form('<form><input type="password"></form>');
    expect(fillLogin(group, { username: "alex", password: "pw" })).toEqual({ username: false, password: true });
  });

  it("does not touch fields a person cannot see", () => {
    document.body.innerHTML = '<form><input name="username"><input type="password" id="trap"></form>';
    const real = { isVisible: (el: HTMLElement) => el.id !== "trap" };
    const group = detectForms(document.body, real)[0]!;
    fillLogin(group, { username: "alex", password: "pw" });
    expect(document.querySelector<HTMLInputElement>("#trap")!.value).toBe("");
  });
});

describe("fillCard", () => {
  const card = { cardholder_name: "Alex Rivera", number: "4111111111111111", exp_month: "8", exp_year: "2028", code: "123" };

  it("fills a checkout with one expiry field", () => {
    const g = form('<form><input autocomplete="cc-name"><input autocomplete="cc-number"><input autocomplete="cc-exp" placeholder="MM / YY"><input autocomplete="cc-csc"></form>');
    expect(fillCard(g.fields, card)).toBe(4);
    const values = Array.from(document.querySelectorAll("input")).map((i) => i.value);
    expect(values).toEqual(["Alex Rivera", "4111111111111111", "08 / 28", "123"]);
  });

  it("fills month and year in separate fields", () => {
    const g = form('<form><input autocomplete="cc-number"><input autocomplete="cc-exp-month"><input autocomplete="cc-exp-year" maxlength="2"></form>');
    fillCard(g.fields, card);
    expect(Array.from(document.querySelectorAll("input")).map((i) => i.value)).toEqual(["4111111111111111", "08", "28"]);
  });

  it("fits a four-character expiry field", () => {
    const g = form('<form><input autocomplete="cc-number"><input autocomplete="cc-exp" maxlength="4"></form>');
    fillCard(g.fields, card);
    expect(document.querySelectorAll("input")[1]!.value).toBe("0828");
  });
});

describe("fillOtp", () => {
  it("fills one box", () => {
    const g = form('<form><input autocomplete="one-time-code"></form>');
    expect(fillOtp(g, "482910")).toBe(true);
    expect(document.querySelector("input")!.value).toBe("482910");
  });

  it("fills one box per digit", () => {
    const boxes = Array.from({ length: 6 }, () => '<input autocomplete="one-time-code" maxlength="1">').join("");
    const g = form(`<form>${boxes}</form>`);
    fillOtp(g, "482910");
    expect(Array.from(document.querySelectorAll("input")).map((i) => i.value).join("")).toBe("482910");
  });

  it("does nothing without a code field", () => {
    expect(fillOtp(form('<form><input name="username"></form>'), "123456")).toBe(false);
  });
});
