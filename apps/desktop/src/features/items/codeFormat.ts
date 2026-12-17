/** "123456" as "123 456", "12345678" as "1234 5678", for reading and checking. */
export function groupCode(code: string): string {
  const split = Math.ceil(code.length / 2);
  return code.length < 6 ? code : `${code.slice(0, split)} ${code.slice(split)}`;
}
