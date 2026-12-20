import { classifyField, detectFields, detectForms } from "../../src/content/detect";

const visible = { isVisible: () => true };

function page(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}
const input = (html: string) => page(html).querySelector("input")!;

describe("classifyField", () => {
  it("trusts autocomplete first", () => {
    expect(classifyField(input('<input autocomplete="username">'))).toBe("username");
    expect(classifyField(input('<input type="text" autocomplete="current-password">'))).toBe("password");
    expect(classifyField(input('<input type="password" autocomplete="new-password">'))).toBe("new_password");
    expect(classifyField(input('<input autocomplete="one-time-code">'))).toBe("otp");
    expect(classifyField(input('<input autocomplete="section-pay billing cc-number">'))).toBe("cc_number");
    expect(classifyField(input('<input autocomplete="cc-csc">'))).toBe("cc_csc");
    expect(classifyField(input('<input autocomplete="cc-exp-month">'))).toBe("cc_exp_month");
  });

  it("reads names, placeholders and labels when there is no autocomplete", () => {
    expect(classifyField(input('<input name="user_name">'))).toBe("username");
    expect(classifyField(input('<input type="email">'))).toBe("username");
    expect(classifyField(input('<input placeholder="Email address">'))).toBe("username");
    expect(classifyField(input('<label for="a">Account ID</label><input id="a">'))).toBe("username");
    expect(classifyField(input('<input name="otp">'))).toBe("otp");
    expect(classifyField(input('<input aria-label="Verification code">'))).toBe("otp");
    expect(classifyField(input('<input name="cardnumber">'))).toBe("cc_number");
    expect(classifyField(input('<input name="cvv">'))).toBe("cc_csc");
    expect(classifyField(input('<input name="exp-date" placeholder="MM / YY">'))).toBe("cc_exp");
    expect(classifyField(input('<input name="expiry_month" placeholder="MM">'))).toBe("cc_exp_month");
    expect(classifyField(input('<input name="expiry_year" placeholder="YYYY">'))).toBe("cc_exp_year");
    expect(classifyField(input('<input name="cardholder">'))).toBe("cc_name");
  });

  it("tells a current password from a new one", () => {
    expect(classifyField(input('<input type="password" name="password">'))).toBe("password");
    expect(classifyField(input('<input type="password" name="confirm_password">'))).toBe("new_password");
    expect(classifyField(input('<input type="password" placeholder="Create a password">'))).toBe("new_password");
  });

  it("does not take a short code field for a one-time code when it is a card or zip code", () => {
    expect(classifyField(input('<input name="zip code" maxlength="5">'))).toBeNull();
    expect(classifyField(input('<input name="promo code" maxlength="6">'))).toBeNull();
    expect(classifyField(input('<input name="code" maxlength="6">'))).toBe("otp");
  });

  it("skips fields that are not for typing a value", () => {
    for (const html of [
      '<input type="hidden" name="username">',
      '<input type="checkbox" name="remember_username">',
      '<input type="submit" value="Login">',
      '<input name="username" disabled>',
      '<input name="username" readonly>',
      '<input name="search">',
      '<input name="first_name">',
    ]) {
      expect(classifyField(input(html))).toBeNull();
    }
  });
});

describe("visibility", () => {
  it("ignores fields a person cannot see, unless told they are visible", () => {
    const root = page('<input name="username"><input type="password">');
    // jsdom has no layout, so the real check finds nothing: this is the hidden-field case.
    expect(detectFields(root)).toEqual([]);
    expect(detectFields(root, visible)).toHaveLength(2);
  });

  it("the real check rejects display:none, visibility:hidden, zero opacity and tiny boxes", async () => {
    const { isVisible } = await import("../../src/content/detect");
    const el = input('<input name="u">');
    el.getBoundingClientRect = () => ({ width: 200, height: 30, right: 300, bottom: 40 }) as DOMRect;
    expect(isVisible(el)).toBe(true);
    el.style.display = "none";
    expect(isVisible(el)).toBe(false);
    el.style.display = "";
    el.style.visibility = "hidden";
    expect(isVisible(el)).toBe(false);
    el.style.visibility = "";
    el.style.opacity = "0";
    expect(isVisible(el)).toBe(false);
    el.style.opacity = "";
    el.getBoundingClientRect = () => ({ width: 1, height: 1, right: 5, bottom: 5 }) as DOMRect;
    expect(isVisible(el)).toBe(false);
  });
});

describe("detectForms", () => {
  it("a sign-in form: username and password", () => {
    const root = page('<form><input name="email" type="email"><input type="password" name="pw"><button>Sign in</button></form>');
    const [form] = detectForms(root, visible);
    expect(form?.kind).toBe("login");
    expect(form?.username?.name).toBe("email");
    expect(form?.password?.name).toBe("pw");
  });

  it("a sign-up form: only new-password fields", () => {
    const root = page('<form><input name="email"><input type="password" autocomplete="new-password"><input type="password" name="confirm_password"></form>');
    const [form] = detectForms(root, visible);
    expect(form?.kind).toBe("signup");
    expect(form?.newPassword).toHaveLength(2);
    expect(form?.password).toBeUndefined();
  });

  it("a change-password form: current and new", () => {
    const root = page('<form><input type="password" name="current"><input type="password" autocomplete="new-password"></form>');
    expect(detectForms(root, visible)[0]?.kind).toBe("change_password");
  });

  describe("a sign-up form whose password box does not say it is new", () => {
    it("a password with a confirm box is a sign-up: both boxes get the new password", () => {
      const root = page('<form><input name="email"><input type="password" name="password"><input type="password" name="password_confirm"></form>');
      const [form] = detectForms(root, visible);
      expect(form?.kind).toBe("signup");
      expect(form?.newPassword.map((el) => el.name)).toEqual(["password", "password_confirm"]);
      expect(form?.password).toBeUndefined();
    });

    it("works whichever word the page uses for the second box", () => {
      for (const label of ["Confirm password", "Repeat password", "Retype password", "Password again", "Re-enter password"]) {
        const root = page(`<form><input name="email"><input type="password" name="pw"><input type="password" placeholder="${label}"></form>`);
        expect(detectForms(root, visible)[0]?.kind, label).toBe("signup");
      }
    });

    it("a box that says it is the new password keeps a change-password form a change-password form", () => {
      const withWords = page('<form><input type="password" name="current_password"><input type="password" placeholder="New password"><input type="password" placeholder="Confirm new password"></form>');
      const [form] = detectForms(withWords, visible);
      expect(form?.kind).toBe("change_password");
      expect(form?.newPassword).toHaveLength(2);
      const marked = page('<form><input type="password" name="password"><input type="password" autocomplete="new-password" placeholder="Confirm"></form>');
      expect(detectForms(marked, visible)[0]?.kind).toBe("change_password");
    });

    it("a box called the current or old password is never taken for a new one", () => {
      const root = page('<form><input type="password" name="old_password"><input type="password" name="password_confirm"></form>');
      expect(detectForms(root, visible)[0]?.kind).toBe("change_password");
    });

    it("a lone password next to a first and last name is a sign-up", () => {
      const root = page('<form><input name="first_name"><input name="lastname"><input name="email" type="email"><input type="password" name="password"></form>');
      const [form] = detectForms(root, visible);
      expect(form?.kind).toBe("signup");
      expect(form?.newPassword.map((el) => el.name)).toEqual(["password"]);
    });

    it("a sign-in form stays a sign-in form: a username, a password, and no name or confirm box", () => {
      const root = page('<form><input name="username"><input type="password" name="password"><label>Remember me <input type="checkbox"></label></form>');
      expect(detectForms(root, visible)[0]?.kind).toBe("login");
    });

    it("a name box on another form of the page does not turn a sign-in into a sign-up", () => {
      const root = page('<form id="a"><input name="first_name"></form><form id="b"><input name="email"><input type="password" name="password"></form>');
      expect(detectForms(root, visible).find((g) => g.password)?.kind).toBe("login");
    });
  });

  it("the first step of a two-step sign-in, then the password step", () => {
    expect(detectForms(page('<form><input name="username"></form>'), visible)[0]?.kind).toBe("login");
    expect(detectForms(page('<form><input type="password" name="password"></form>'), visible)[0]?.kind).toBe("login");
  });

  it("a one-time code step", () => {
    const [form] = detectForms(page('<form><input autocomplete="one-time-code"></form>'), visible);
    expect(form?.kind).toBe("otp");
    expect(form?.otp).toBeDefined();
  });

  it("a checkout form is a card form", () => {
    const [form] = detectForms(
      page('<form><input autocomplete="cc-name"><input autocomplete="cc-number"><input autocomplete="cc-exp"><input autocomplete="cc-csc"></form>'),
      visible,
    );
    expect(form?.kind).toBe("card");
    expect(form?.fields.map((f) => f.kind)).toEqual(["cc_name", "cc_number", "cc_exp", "cc_csc"]);
  });

  it("fields outside a <form> are grouped together", () => {
    const [group] = detectForms(page('<div><input name="user"><input type="password"></div>'), visible);
    expect(group?.form).toBeNull();
    expect(group?.kind).toBe("login");
  });

  it("two forms on one page stay separate", () => {
    const root = page(
      '<form id="a"><input name="email"><input type="password"></form><form id="b"><input type="password" autocomplete="new-password"></form>',
    );
    expect(detectForms(root, visible).map((g) => g.kind)).toEqual(["login", "signup"]);
  });

  it("finds fields inside an open shadow root", () => {
    const root = page('<div id="host"></div>');
    const shadow = root.querySelector("#host")!.attachShadow({ mode: "open" });
    shadow.innerHTML = '<input name="username"><input type="password">';
    expect(detectForms(root, visible)[0]?.kind).toBe("login");
  });

  it("finds nothing on a page with only a search box and a newsletter field", () => {
    expect(detectForms(page('<input type="search" name="q"><input type="text" name="newsletter">'), visible)).toEqual([]);
  });
});
