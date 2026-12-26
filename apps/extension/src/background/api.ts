// The sync server's HTTP API. It only ever sees ciphertext, the Auth Key and tokens.

export type KdfParamsJson = {
  version: number;
  algorithm: string;
  m_cost: number;
  t_cost: number;
  p_cost: number;
  salt: number[] | string;
};

export type TokenResponse = {
  access_token: string;
  refresh_token: string;
  device_id: string;
  kdf_params: KdfParamsJson | null;
  wrapped_vault_key: string | null;
  wrapped_nonce: string | null;
};

export type RawItem = {
  id: string;
  item_type: string;
  ciphertext: string;
  nonce: string;
  version: number;
  deleted: boolean;
  updated_at: string;
};

export type ItemPage = { items: RawItem[]; cursor: string };

/** status 0 means the server could not be reached at all. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** The server's `detail`, which may be an object (a version conflict carries the current copy). */
    readonly detail: unknown,
  ) {
    super(status === 0 ? "network" : `http ${status}`);
    this.name = "ApiError";
  }
}

/**
 * When the server issued an access token, in Unix seconds: its clock as of then. Read from the
 * token's own claims, unverified, because it came straight from the server and is only used as a
 * time. `null` if the token does not say.
 */
export function tokenTime(accessToken: string): number | null {
  try {
    const claims = accessToken.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/");
    const { iat } = JSON.parse(atob(claims)) as { iat?: unknown };
    return typeof iat === "number" ? iat : null;
  } catch {
    return null;
  }
}

export type ApiOptions = {
  baseUrl: string;
  fetch?: typeof fetch;
  /** How long to wait for a response before treating the server as unreachable. */
  timeoutMs?: number;
};

export type Api = ReturnType<typeof createApi>;

export function createApi({ baseUrl, fetch: fetchImpl, timeoutMs = 15_000 }: ApiOptions) {
  const root = `${baseUrl.replace(/\/+$/, "")}/api/v1`;

  async function request<T>(
    path: string,
    init: { method?: string; body?: unknown; token?: string; timeoutMs?: number } = {},
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? timeoutMs);
    let response: Response;
    try {
      response = await (fetchImpl ?? fetch)(`${root}${path}`, {
        method: init.method ?? (init.body === undefined ? "GET" : "POST"),
        headers: {
          ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: controller.signal,
        // Never send or keep cookies: the server uses bearer tokens only.
        credentials: "omit",
      });
    } catch {
      throw new ApiError(0, null);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      let detail: unknown = null;
      try {
        detail = ((await response.json()) as { detail?: unknown }).detail ?? null;
      } catch {
        // No JSON body; the status says enough.
      }
      throw new ApiError(response.status, detail);
    }
    return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
  }

  return {
    prelogin: (email: string) =>
      request<{ kdf_params: KdfParamsJson | null }>("/auth/prelogin", { body: { email } }),
    login: (email: string, authKey: string, deviceName: string) =>
      request<TokenResponse>("/auth/login", {
        body: { email, auth_key: authKey, device_name: deviceName },
      }),
    refresh: (refreshToken: string, options?: { timeoutMs?: number }) =>
      request<TokenResponse>("/auth/refresh", {
        body: { refresh_token: refreshToken },
        timeoutMs: options?.timeoutMs,
      }),
    logout: (token: string) => request<void>("/auth/logout", { method: "POST", token, body: {} }),
    listItems: (token: string, since?: string) =>
      request<ItemPage>(`/items${since ? `?since=${encodeURIComponent(since)}` : ""}`, { token }),
    putItem: (
      token: string,
      id: string,
      item: { item_type: string; ciphertext: string; nonce: string; base_version: number | null; deleted: boolean },
    ) => request<RawItem>(`/items/${id}`, { method: "PUT", token, body: item }),
  };
}
