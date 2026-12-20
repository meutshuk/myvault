import { describe, expect, it } from "vitest";

import {
  ART_HEIGHT,
  ART_WIDTH,
  fingerprintDigest,
  publicKeyFingerprint,
  randomart,
  randomartRows,
} from "./fingerprint";

// A throwaway public key generated with ssh-keygen for these tests. The
// expected picture is what `ssh-keygen -lv -E sha256` printed for it.
const PUBLIC_KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGWZUMG1Sv0mSSEmp9be4E8j/HFFB9Gv6AO833OPlRrD fixture";
const FINGERPRINT = "SHA256:eCX0JCAxMIWiWW5CTArqllfOkOEEeYtq5ZYD33uAr2g";
const OPENSSH_ART = [
  "+o=*=...o .      ",
  "=+=ooo . +       ",
  "==o+..  . o      ",
  "=o+o=  . o       ",
  ".*=.+o. S        ",
  "o..B o .         ",
  ". . o o          ",
  " E.  o .         ",
  ".. .. .          ",
];

describe("fingerprint pictures", () => {
  it("draws the same picture as ssh-keygen", () => {
    const digest = fingerprintDigest(FINGERPRINT);
    expect(digest).not.toBeNull();
    expect(randomartRows(randomart(digest!))).toEqual(OPENSSH_ART);
  });

  it("produces a 17 by 9 grid", () => {
    const art = randomart(fingerprintDigest(FINGERPRINT)!);
    expect(art.cells).toHaveLength(ART_WIDTH * ART_HEIGHT);
  });

  it("rejects strings that are not SHA256 fingerprints", () => {
    expect(fingerprintDigest("MD5:aa:bb")).toBeNull();
    expect(fingerprintDigest("SHA256:not base64!")).toBeNull();
    expect(fingerprintDigest("")).toBeNull();
  });

  it("computes the OpenSSH fingerprint of a public key", async () => {
    await expect(publicKeyFingerprint(PUBLIC_KEY)).resolves.toBe(FINGERPRINT);
  });

  it("returns null for text that is not a public key", async () => {
    await expect(publicKeyFingerprint("hello")).resolves.toBeNull();
  });
});
