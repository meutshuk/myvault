/**
 * The commands the Quick run chips can send. They are fixed here, in the UI, and nothing else can
 * reach the terminal this way: a chip types one of these and presses Enter, exactly as the
 * keyboard would.
 */
export const QUICK_COMMANDS = ["uptime", "whoami", "df -h", "ls -la", "docker ps", "clear"] as const;

export type QuickCommand = (typeof QUICK_COMMANDS)[number];

/** What the terminal receives for a chip: the command, then Enter. */
export function quickRunBytes(command: QuickCommand): Uint8Array {
  return new TextEncoder().encode(`${command}\r`);
}
