import { describe, expect, it } from "vitest";
import {
  base64ToBytes,
  bytesToBase64,
  decryptItem,
  deriveAuthKey,
  deriveMasterKey,
  encryptItem,
  generatePassword,
  unwrapVaultKey,
} from "../src/lib/crypto";
import type { KdfParams, LoginPayload } from "../src/lib/types";

describe("Extension Crypto", () => {
  it("converts bytes to base64 and back", () => {
    const original = new Uint8Array([0, 1, 2, 255, 128, 64]);
    const b64 = bytesToBase64(original);
    const roundtrip = base64ToBytes(b64);
    expect(roundtrip).toEqual(original);
  });

  it("derives deterministic master key with Argon2id and auth key with HKDF", async () => {
    const salt = new Uint8Array(16);
    salt.fill(7);
    const kdfParams: KdfParams = {
      version: 1,
      algorithm: "argon2id",
      m_cost: 512,
      t_cost: 1,
      p_cost: 1,
      salt: bytesToBase64(salt),
    };

    const masterKey1 = await deriveMasterKey("super-secret-passphrase", kdfParams);
    const masterKey2 = await deriveMasterKey("super-secret-passphrase", kdfParams);
    expect(masterKey1.length).toBe(32);
    expect(masterKey1).toEqual(masterKey2);

    const authKey1 = await deriveAuthKey(masterKey1);
    const authKey2 = await deriveAuthKey(masterKey2);
    expect(typeof authKey1).toBe("string");
    expect(authKey1).toBe(authKey2);
    expect(authKey1.length).toBeGreaterThan(0);
  });

  it("handles salt represented as a JSON array of numbers (Serde format)", async () => {
    const rawSalt = [142, 144, 113, 241, 27, 30, 87, 227, 225, 97, 99, 51, 67, 28, 159, 75];
    const kdfParamsWithArray: KdfParams = {
      version: 1,
      algorithm: "argon2id",
      m_cost: 512,
      t_cost: 1,
      p_cost: 1,
      salt: rawSalt,
    };

    const kdfParamsWithB64: KdfParams = {
      ...kdfParamsWithArray,
      salt: bytesToBase64(new Uint8Array(rawSalt)),
    };

    const keyFromArray = await deriveMasterKey("password123", kdfParamsWithArray);
    const keyFromB64 = await deriveMasterKey("password123", kdfParamsWithB64);

    expect(keyFromArray.length).toBe(32);
    expect(keyFromArray).toEqual(keyFromB64);
  });

  it("normalizes URL-safe and unpadded Base64 strings in base64ToBytes", () => {
    const original = new Uint8Array([251, 239]); // Base64 is "++8="; URL-safe is "--8"
    const unpaddedUrlSafe = "--8";
    const decoded = base64ToBytes(unpaddedUrlSafe);
    expect(decoded).toEqual(original);
  });

  it("encrypts and decrypts item payload with correct AAD", async () => {
    const vaultKey = new Uint8Array(32);
    crypto.getRandomValues(vaultKey);

    const payload: LoginPayload = {
      type: "login",
      name: "GitHub",
      username: "octocat",
      password: "correct-horse-battery-staple",
      urls: ["https://github.com"],
      notes: "Dev account",
    };

    const itemId = "item-uuid-1234";
    const enc = await encryptItem(vaultKey, payload, itemId, "login", 1);
    expect(enc.ciphertext).toBeDefined();
    expect(enc.nonce).toBeDefined();

    const decrypted = await decryptItem<LoginPayload>(
      vaultKey,
      enc.ciphertext,
      enc.nonce,
      itemId,
      "login",
      1
    );

    expect(decrypted).toEqual(payload);
  });

  it("rejects decryption if item ID or type does not match AAD", async () => {
    const vaultKey = new Uint8Array(32);
    crypto.getRandomValues(vaultKey);

    const payload: LoginPayload = {
      type: "login",
      name: "GitLab",
      username: "user1",
      password: "secretpassword",
      urls: ["https://gitlab.com"],
      notes: "",
    };

    const enc = await encryptItem(vaultKey, payload, "id-1", "login", 1);

    // Wrong ID in AAD
    await expect(
      decryptItem(vaultKey, enc.ciphertext, enc.nonce, "wrong-id", "login", 1)
    ).rejects.toThrow();

    // Wrong type in AAD
    await expect(
      decryptItem(vaultKey, enc.ciphertext, enc.nonce, "id-1", "note", 1)
    ).rejects.toThrow();
  });

  it("unwraps vault key encrypted under master key", async () => {
    const masterKey = new Uint8Array(32);
    const vaultKey = new Uint8Array(32);
    crypto.getRandomValues(masterKey);
    crypto.getRandomValues(vaultKey);

    // Simulate wrapping vault key
    const nonce = new Uint8Array(12);
    crypto.getRandomValues(nonce);
    const aad = new TextEncoder().encode("myvault:vault-key-wrap:v1");

    const cryptoKey = await crypto.subtle.importKey("raw", masterKey, { name: "AES-GCM" }, false, [
      "encrypt",
    ]);
    const wrapped = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
      cryptoKey,
      vaultKey
    );

    const unwrapped = await unwrapVaultKey(
      masterKey,
      bytesToBase64(new Uint8Array(wrapped)),
      bytesToBase64(nonce),
      1
    );

    expect(unwrapped).toEqual(vaultKey);
  });

  it("generates passwords of requested length", () => {
    const p1 = generatePassword(24);
    const p2 = generatePassword(24);
    expect(p1.length).toBe(24);
    expect(p2.length).toBe(24);
    expect(p1).not.toBe(p2);
  });
});
