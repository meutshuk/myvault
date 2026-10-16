import { argon2id } from "hash-wasm";
import type { KdfParams, LoginPayload } from "./types";

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(input: string | number[] | Uint8Array): Uint8Array {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (Array.isArray(input)) {
    return new Uint8Array(input);
  }
  if (typeof input !== "string") {
    throw new Error(`Expected base64 string or byte array, got ${typeof input}`);
  }
  let clean = input.trim().replace(/-/g, "+").replace(/_/g, "/");
  while (clean.length % 4 !== 0) {
    clean += "=";
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function deriveMasterKey(password: string, params: KdfParams): Promise<Uint8Array> {
  const saltBytes = base64ToBytes(params.salt);
  const hashHex = await argon2id({
    password,
    salt: saltBytes,
    parallelism: params.p_cost,
    iterations: params.t_cost,
    memorySize: params.m_cost,
    hashLength: 32,
    outputType: "hex",
  });

  const masterKey = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    masterKey[i] = parseInt(hashHex.substring(i * 2, i * 2 + 2), 16);
  }
  return masterKey;
}

export async function deriveAuthKey(masterKey: Uint8Array): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    masterKey as unknown as BufferSource,
    { name: "HKDF" },
    false,
    ["deriveBits"]
  );
  const info = new TextEncoder().encode("myvault-auth-v1");
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(32),
      info,
    },
    keyMaterial,
    256
  );
  return bytesToBase64(new Uint8Array(derivedBits));
}

export async function unwrapVaultKey(
  masterKey: Uint8Array,
  wrappedVaultKeyB64: string,
  nonceB64: string,
  paramsVersion: number = 1
): Promise<Uint8Array> {
  const ciphertext = base64ToBytes(wrappedVaultKeyB64);
  const nonce = base64ToBytes(nonceB64);
  const aad = new TextEncoder().encode(`myvault:vault-key-wrap:v${paramsVersion}`);

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    masterKey as unknown as BufferSource,
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );

  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: nonce as unknown as BufferSource,
      additionalData: aad,
      tagLength: 128,
    },
    cryptoKey,
    ciphertext as unknown as BufferSource
  );

  return new Uint8Array(decrypted);
}

export async function decryptItem<T = LoginPayload>(
  vaultKey: Uint8Array,
  ciphertextB64: string,
  nonceB64: string,
  itemId: string,
  itemType: string,
  schemaVersion: number = 1
): Promise<T> {
  const ciphertext = base64ToBytes(ciphertextB64);
  const nonce = base64ToBytes(nonceB64);
  const aad = new TextEncoder().encode(`myvault:item:v${schemaVersion}:${itemType}:${itemId}`);

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    vaultKey as unknown as BufferSource,
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );

  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: nonce as unknown as BufferSource,
      additionalData: aad,
      tagLength: 128,
    },
    cryptoKey,
    ciphertext as unknown as BufferSource
  );

  const json = new TextDecoder().decode(decrypted);
  return JSON.parse(json) as T;
}

export async function encryptItem<T = LoginPayload>(
  vaultKey: Uint8Array,
  payload: T,
  itemId: string,
  itemType: string,
  schemaVersion: number = 1
): Promise<{ ciphertext: string; nonce: string }> {
  const nonce = new Uint8Array(12);
  crypto.getRandomValues(nonce);

  const aad = new TextEncoder().encode(`myvault:item:v${schemaVersion}:${itemType}:${itemId}`);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    vaultKey as unknown as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt"]
  );

  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: nonce as unknown as BufferSource,
      additionalData: aad,
      tagLength: 128,
    },
    cryptoKey,
    encoded
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    nonce: bytesToBase64(nonce),
  };
}

export function generatePassword(length = 20): string {
  const charset = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()-_=+";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let result = "";
  for (let i = 0; i < length; i++) {
    result += charset[bytes[i] % charset.length];
  }
  return result;
}
