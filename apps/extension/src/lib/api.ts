import type { KdfParams, RawItem } from "./types";

export type PreloginResult = {
  kdf_params: KdfParams | null;
};

export type LoginResult = {
  access_token: string;
  refresh_token: string;
  device_id: string;
  kdf_params: KdfParams | null;
  wrapped_vault_key: string | null;
  wrapped_nonce: string | null;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function prelogin(serverUrl: string, email: string): Promise<PreloginResult> {
  const url = `${serverUrl.replace(/\/+$/, "")}/api/v1/auth/prelogin`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "Prelogin failed");
    throw new ApiError(res.status, text);
  }
  return res.json() as Promise<PreloginResult>;
}

export async function login(
  serverUrl: string,
  email: string,
  authKey: string,
  deviceName: string = "Chrome Extension"
): Promise<LoginResult> {
  const url = `${serverUrl.replace(/\/+$/, "")}/api/v1/auth/login`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, auth_key: authKey, device_name: deviceName }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "Login failed");
    throw new ApiError(res.status, text);
  }
  return res.json() as Promise<LoginResult>;
}

export async function listItems(serverUrl: string, accessToken: string): Promise<RawItem[]> {
  const url = `${serverUrl.replace(/\/+$/, "")}/api/v1/items`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "Failed to fetch items");
    throw new ApiError(res.status, text);
  }
  const data = (await res.json()) as { items: RawItem[] };
  return data.items || [];
}

export async function refresh(serverUrl: string, refreshToken: string): Promise<LoginResult> {
  const url = `${serverUrl.replace(/\/+$/, "")}/api/v1/auth/refresh`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "Refresh failed");
    throw new ApiError(res.status, text);
  }
  return res.json() as Promise<LoginResult>;
}

export async function putItem(
  serverUrl: string,
  accessToken: string,
  itemId: string,
  itemType: string,
  ciphertext: string,
  nonce: string,
  baseVersion?: number | null,
  deleted: boolean = false
): Promise<void> {
  const url = `${serverUrl.replace(/\/+$/, "")}/api/v1/items/${itemId}`;
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      item_type: itemType,
      ciphertext,
      nonce,
      base_version: baseVersion ?? null,
      deleted,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "Failed to save item");
    throw new ApiError(res.status, text);
  }
}

