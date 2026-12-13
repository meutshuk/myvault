import { decodeBase64, encodeBase64 } from "./base64";

/**
 * Fingerprint pictures use the same walk as OpenSSH's "randomart" (the
 * "drunken bishop"), so the picture MyVault shows has the same shape as the
 * one `ssh-keygen -lv` prints for the same key.
 */
export const ART_WIDTH = 17;
export const ART_HEIGHT = 9;

/** Highest visit count OpenSSH distinguishes before it marks start and end. */
const MAX_LEVEL = 14;

export type Randomart = {
  /** Visit counts, row by row, ART_WIDTH * ART_HEIGHT cells, capped at 14. */
  cells: number[];
  start: number;
  end: number;
};

/** Decodes the digest from an OpenSSH fingerprint such as "SHA256:abc…". */
export function fingerprintDigest(fingerprint: string): Uint8Array | null {
  const match = /^SHA256:([A-Za-z0-9+/]+)=*$/.exec(fingerprint.trim());
  if (!match) return null;
  const body = match[1];
  try {
    return decodeBase64(body + "=".repeat((4 - (body.length % 4)) % 4));
  } catch {
    return null;
  }
}

export function randomart(digest: Uint8Array): Randomart {
  const cells = new Array<number>(ART_WIDTH * ART_HEIGHT).fill(0);
  let x = Math.floor(ART_WIDTH / 2);
  let y = Math.floor(ART_HEIGHT / 2);
  const start = y * ART_WIDTH + x;

  for (const byte of digest) {
    let input = byte;
    for (let step = 0; step < 4; step += 1) {
      x = clamp(x + (input & 0x1 ? 1 : -1), ART_WIDTH - 1);
      y = clamp(y + (input & 0x2 ? 1 : -1), ART_HEIGHT - 1);
      const index = y * ART_WIDTH + x;
      if (cells[index] < MAX_LEVEL) cells[index] += 1;
      input >>= 2;
    }
  }

  return { cells, start, end: y * ART_WIDTH + x };
}

/** The picture as OpenSSH draws it, one string per row (used to test the walk). */
export function randomartRows(art: Randomart): string[] {
  const symbols = " .o+=*BOX@%&#/^";
  const rows: string[] = [];
  for (let row = 0; row < ART_HEIGHT; row += 1) {
    let line = "";
    for (let column = 0; column < ART_WIDTH; column += 1) {
      const index = row * ART_WIDTH + column;
      if (index === art.end) line += "E";
      else if (index === art.start) line += "S";
      else line += symbols[art.cells[index]];
    }
    rows.push(line);
  }
  return rows;
}

/**
 * The OpenSSH SHA256 fingerprint of a public key line ("ssh-ed25519 AAAA… comment"),
 * or null when the line is not a public key.
 */
export async function publicKeyFingerprint(publicKey: string): Promise<string | null> {
  const blob = publicKey.trim().split(/\s+/)[1];
  if (!blob) return null;
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(blob);
  } catch {
    return null;
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return `SHA256:${encodeBase64(digest).replace(/=+$/, "")}`;
}

function clamp(value: number, max: number): number {
  return Math.max(0, Math.min(max, value));
}
