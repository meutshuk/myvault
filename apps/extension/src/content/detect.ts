// Finds the fields a page wants a login, a one-time code or a card in. Runs in the page, so
// it only reads the DOM: it holds no keys and knows nothing about what is saved.
//
// Signals, strongest first: the `autocomplete` attribute, the input type, then the words in
// name, id, placeholder, aria-label and the label text. A field nobody can see is ignored,
// because a hidden field is how a page would trick an autofill into leaking a value.

export type FieldKind =
  | "username"
  | "password"
  | "new_password"
  | "otp"
  | "cc_name"
  | "cc_number"
  | "cc_exp"
  | "cc_exp_month"
  | "cc_exp_year"
  | "cc_csc";

export type FormKind = "login" | "signup" | "change_password" | "otp" | "card";

export type Field = { element: HTMLInputElement; kind: FieldKind };

export type FormGroup = {
  kind: FormKind;
  /** The <form>, or null for fields that are not in one. */
  form: HTMLFormElement | null;
  fields: Field[];
  username?: HTMLInputElement;
  password?: HTMLInputElement;
  newPassword: HTMLInputElement[];
  otp?: HTMLInputElement;
};

export type DetectOptions = {
  /** Decides whether a person could see and use the field. Tests replace it. */
  isVisible?: (element: HTMLElement) => boolean;
};

const AUTOCOMPLETE: Record<string, FieldKind> = {
  username: "username",
  email: "username",
  "current-password": "password",
  "new-password": "new_password",
  "one-time-code": "otp",
  "cc-name": "cc_name",
  "cc-number": "cc_number",
  "cc-exp": "cc_exp",
  "cc-exp-month": "cc_exp_month",
  "cc-exp-year": "cc_exp_year",
  "cc-csc": "cc_csc",
};

const SKIPPED_TYPES = new Set(["hidden", "submit", "button", "reset", "image", "checkbox", "radio", "file", "range", "color", "date"]);

/** Real layout check. A field that is hidden, collapsed, transparent or off screen is not used. */
export function isVisible(element: HTMLElement): boolean {
  if (!element.isConnected) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return false;
  const style = getComputedStyle(element);
  if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) return false;
  if (rect.right < 0 || rect.bottom < 0) return false;
  return true;
}

function labelText(element: HTMLInputElement): string {
  const parts: string[] = [];
  for (const label of Array.from(element.labels ?? [])) parts.push(label.textContent ?? "");
  const labelledBy = element.getAttribute("aria-labelledby");
  if (labelledBy) {
    for (const id of labelledBy.split(/\s+/)) {
      const node = element.getRootNode() instanceof ShadowRoot ? (element.getRootNode() as ShadowRoot).getElementById(id) : element.ownerDocument.getElementById(id);
      if (node) parts.push(node.textContent ?? "");
    }
  }
  return parts.join(" ");
}

function hints(element: HTMLInputElement): string {
  return [element.name, element.id, element.placeholder, element.getAttribute("aria-label") ?? "", labelText(element)]
    .join(" ")
    .toLowerCase()
    .replace(/[_\-.[\]]+/g, " ");
}

const has = (text: string, pattern: RegExp) => pattern.test(text);

/** What a single input is for, or null if it is not one of ours. */
export function classifyField(element: HTMLInputElement): FieldKind | null {
  const type = (element.type || "text").toLowerCase();
  if (SKIPPED_TYPES.has(type) || element.disabled || element.readOnly) return null;

  for (const token of (element.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/)) {
    const kind = AUTOCOMPLETE[token];
    if (kind) return kind;
  }

  const text = hints(element);

  if (type === "password") {
    if (has(text, /\b(new|create|choose|confirm|repeat|retype|re enter)\b/)) return "new_password";
    return "password";
  }

  const namedAsCode = has(text, /\b(one time|otp|2fa|two factor|verification code|security code sent|authenticator|totp)\b/);
  const shortCodeField =
    has(text, /\bcode\b/) &&
    element.maxLength > 0 &&
    element.maxLength <= 8 &&
    !has(text, /\b(cvc|cvv|csc|zip|postal|promo|coupon|gift)\b/);
  if (namedAsCode || shortCodeField) return "otp";

  if (has(text, /\b(cc number|card number|credit card|debit card|cardnumber|ccnum)\b/) || has(text, /\bcard\b.*\bnumber\b/)) return "cc_number";
  if (has(text, /\b(cvc|cvv|csc|cvv2|security code|card code)\b/)) return "cc_csc";
  if (has(text, /(\bcc exp|\bexpir|\bexp date|valid thru|\bmm ?\/? ?yy)/)) {
    if (has(text, /\bmonth|\bmm\b/) && !has(text, /year|yy/)) return "cc_exp_month";
    if (has(text, /\byear|\byy(yy)?\b/) && !has(text, /month|mm/)) return "cc_exp_year";
    return "cc_exp";
  }
  if (has(text, /\b(name on card|cardholder|card holder|cc name)\b/)) return "cc_name";

  if (type === "email" || (type === "tel" && has(text, /\b(user|login|account)\b/))) return "username";
  if (has(text, /\b(user ?name|userid|user id|login|e ?mail|account|identifier|sign in)\b/)) return "username";
  return null;
}

/** Every input in the document, including inside open shadow roots. */
export function collectInputs(root: Document | ShadowRoot | Element): HTMLInputElement[] {
  const found: HTMLInputElement[] = [];
  const walk = (node: Document | ShadowRoot | Element) => {
    for (const input of Array.from(node.querySelectorAll("input"))) found.push(input);
    for (const element of Array.from(node.querySelectorAll("*"))) {
      if (element.shadowRoot) walk(element.shadowRoot);
    }
  };
  walk(root);
  return found;
}

export function detectFields(root: Document | ShadowRoot | Element, options: DetectOptions = {}): Field[] {
  const visible = options.isVisible ?? isVisible;
  const fields: Field[] = [];
  for (const element of collectInputs(root)) {
    const kind = classifyField(element);
    if (kind && visible(element)) fields.push({ element, kind });
  }
  return fields;
}

/** Fields grouped the way a person sees forms, and what each form is for. */
export function detectForms(root: Document | ShadowRoot | Element, options: DetectOptions = {}): FormGroup[] {
  const byForm = new Map<HTMLFormElement | null, Field[]>();
  for (const field of detectFields(root, options)) {
    const key = field.element.form;
    byForm.set(key, [...(byForm.get(key) ?? []), field]);
  }

  const groups: FormGroup[] = [];
  for (const [form, fields] of byForm) {
    const of = (kind: FieldKind) => fields.filter((field) => field.kind === kind).map((field) => field.element);
    const passwords = of("password");
    const newPasswords = of("new_password");
    const usernames = of("username");
    const otp = of("otp")[0];
    const cardFields = fields.filter((field) => field.kind.startsWith("cc_"));

    let kind: FormKind | null = null;
    if (cardFields.some((field) => field.kind === "cc_number")) kind = "card";
    else if (newPasswords.length > 0 && passwords.length > 0) kind = "change_password";
    else if (newPasswords.length > 0) kind = "signup";
    else if (passwords.length > 0) kind = "login";
    else if (otp) kind = "otp";
    else if (usernames.length > 0) kind = "login"; // the first step of a two-step sign-in

    if (!kind) continue;
    // A username field goes with the password field after it, if the form has both.
    const password = passwords[0];
    const username = password ? (usernames.filter((u) => u.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1) ?? usernames[0]) : usernames[0];
    groups.push({ kind, form, fields, username, password, newPassword: newPasswords, otp });
  }
  return groups;
}
