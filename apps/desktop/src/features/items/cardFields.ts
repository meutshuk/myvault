/** Small helpers for showing and reading the parts of a credit card. */

/** The digits of a number typed with spaces or dashes in it. */
export function digitsOnly(text: string): string {
  return text.replace(/[\s-]/g, "");
}

/** "4111111111111111" as "4111 1111 1111 1111", for reading. */
export function groupNumber(number: string): string {
  const digits = digitsOnly(number);
  return digits.replace(/(.{4})(?=.)/g, "$1 ");
}

/** The number with all but its last four digits hidden: "•••• 4242". */
export function maskNumber(number: string): string {
  const digits = digitsOnly(number);
  return digits.length < 4 ? "••••" : `•••• ${digits.slice(-4)}`;
}

/** A stored month and year as the "MM/YY" people write. */
export function formatExpiry(month: string, year: string): string {
  if (!month && !year) return "";
  const short = year.startsWith("20") && year.length === 4 ? year.slice(2) : year;
  return `${month}/${short}`;
}

export type Expiry = { month: string; year: string };

/**
 * Reads what was typed into the expiry box: "9/30", "09/30", "0930" and "09 / 2030"
 * all work. An empty box means no expiry. Returns null when it cannot be read.
 */
export function parseExpiry(text: string): Expiry | null {
  const typed = text.trim();
  if (typed === "") return { month: "", year: "" };
  const match = /^(\d{1,2})\s*[/.\-\s]?\s*(\d{2}|\d{4})$/.exec(typed);
  if (!match) return null;
  const month = match[1].padStart(2, "0");
  if (Number(month) < 1 || Number(month) > 12) return null;
  const year = match[2].length === 2 ? `20${match[2]}` : match[2];
  return { month, year };
}

/** Why a card cannot be saved, in words for the person filling it in; null when it can. */
export function cardProblem(fields: { number: string; expiry: string; code: string; pin: string }): string | null {
  const number = digitsOnly(fields.number);
  if (number !== "" && !/^\d{12,19}$/.test(number)) {
    return "The card number should be 12 to 19 digits.";
  }
  if (parseExpiry(fields.expiry) === null) {
    return "Write the expiry date as MM/YY, such as 09/30.";
  }
  const code = fields.code.trim();
  if (code !== "" && !/^\d{3,4}$/.test(code)) {
    return "The security code should be 3 or 4 digits.";
  }
  const pin = fields.pin.trim();
  if (pin !== "" && !/^\d{4,12}$/.test(pin)) {
    return "The PIN should be 4 to 12 digits.";
  }
  return null;
}
