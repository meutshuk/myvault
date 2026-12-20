// Puts values into a page's fields the way a person typing would, so the page's own
// scripts (React, Vue, validation) notice. Runs in the page; the values come from the
// background only after the person chose them.
import type { Field, FormGroup } from "./detect";

/** Sets a value through the browser's own setter, which frameworks cannot override, then
 *  fires the events a keyboard would. */
export function setValue(element: HTMLInputElement, value: string): void {
  const proto = Object.getPrototypeOf(element) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set ?? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  element.focus({ preventScroll: true });
  if (setter) setter.call(element, value);
  else element.value = value;
  element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  element.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  element.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, composed: true }));
}

export type LoginValues = { username: string; password: string };

/** Fills the username and password of a sign-in group. Returns what it filled. */
export function fillLogin(group: FormGroup, values: LoginValues): { username: boolean; password: boolean } {
  let username = false;
  let password = false;
  if (group.username && values.username) {
    setValue(group.username, values.username);
    username = true;
  }
  if (group.password) {
    setValue(group.password, values.password);
    password = true;
  }
  return { username, password };
}

/**
 * Puts a generated password in every new-password box of a sign-up or change-password form, so a
 * confirm box matches. A current password is never touched. Returns how many boxes it filled.
 */
export function fillGenerated(group: FormGroup, password: string): number {
  for (const element of group.newPassword) setValue(element, password);
  return group.newPassword.length;
}

export type CardValues = {
  cardholder_name: string;
  number: string;
  exp_month: string;
  exp_year: string;
  code: string;
};

function expiryFor(element: HTMLInputElement, month: string, year: string): string {
  const mm = month.padStart(2, "0");
  const yyyy = year.length === 2 ? `20${year}` : year;
  const placeholder = element.placeholder.toLowerCase();
  const separator = / \/ /.test(placeholder) ? " / " : /\//.test(placeholder) ? "/" : /^mm ?yy/.test(placeholder) ? "" : "/";
  if (element.maxLength === 4) return `${mm}${yyyy.slice(-2)}`;
  if (placeholder.includes("yyyy") || element.maxLength >= 7) return `${mm}${separator}${yyyy}`;
  return `${mm}${separator}${yyyy.slice(-2)}`;
}

/** Fills a checkout form. Month and year as one field or two, in whatever shape it asks. */
export function fillCard(fields: Field[], card: CardValues): number {
  let filled = 0;
  for (const { element, kind } of fields) {
    switch (kind) {
      case "cc_name":
        setValue(element, card.cardholder_name);
        break;
      case "cc_number":
        setValue(element, card.number);
        break;
      case "cc_exp":
        setValue(element, expiryFor(element, card.exp_month, card.exp_year));
        break;
      case "cc_exp_month":
        setValue(element, card.exp_month.padStart(2, "0"));
        break;
      case "cc_exp_year":
        setValue(element, element.maxLength === 2 ? card.exp_year.slice(-2) : card.exp_year.length === 2 ? `20${card.exp_year}` : card.exp_year);
        break;
      case "cc_csc":
        setValue(element, card.code);
        break;
      default:
        continue;
    }
    filled += 1;
  }
  return filled;
}

/** Fills a one-time code. Some pages use one box per digit; those are filled digit by digit. */
export function fillOtp(group: FormGroup, code: string): boolean {
  const boxes = group.fields.filter((field) => field.kind === "otp").map((field) => field.element);
  if (boxes.length === 0) return false;
  if (boxes.length > 1 && boxes.every((box) => box.maxLength === 1)) {
    boxes.forEach((box, index) => setValue(box, code[index] ?? ""));
  } else {
    setValue(boxes[0]!, code);
  }
  return true;
}
