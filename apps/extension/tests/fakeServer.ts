// An in-memory sync server for tests: the same paths, statuses and conflict bodies as
// apps/server, with the fixture vault (written by the native code) as its one account.
import fixture from "../../../crates/myvault-wasm/tests/fixtures/native_vault.json";
import type { KdfParamsJson, RawItem } from "../src/background/api";

export const ACCOUNT = {
  email: "me@example.com",
  password: fixture.password,
  kdf: fixture.kdf_params as KdfParamsJson,
  authKey: fixture.auth_key,
  wrappedVaultKey: fixture.wrapped_vault_key,
  wrappedNonce: fixture.wrapped_nonce,
  vaultKeyHex: fixture.vault_key_hex,
};

export const FIXTURE_ITEMS = fixture.items;

type Device = { id: string; refresh: string; revoked: boolean };

export class FakeServer {
  readonly items = new Map<string, RawItem>();
  readonly calls: string[] = [];
  /** Items per page for GET /items, like the server's max_items_per_request. */
  pageSize = 500;
  /** How long a PUT takes to be answered. */
  putDelayMs = 0;
  /** When set, every request fails as if the server could not be reached. */
  offline = false;
  /** What the server's clock says in the access tokens it hands out (Unix seconds). Unset: nothing. */
  time: number | null = null;
  private devices: Device[] = [];
  private accessTokens = new Set<string>();
  private counter = 0;
  private clock = Date.UTC(2026, 11, 1);

  readonly fetch: typeof fetch = async (input, init) => {
    if (this.offline) throw new TypeError("network down");
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const method = init?.method ?? "GET";
    this.calls.push(`${method} ${path}`);
    const headers = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const token = headers.get("Authorization")?.replace(/^Bearer /, "");

    if (method === "POST" && path === "/auth/prelogin") {
      return json({ kdf_params: body.email === ACCOUNT.email ? ACCOUNT.kdf : null });
    }
    if (method === "POST" && path === "/auth/login") {
      if (body.email !== ACCOUNT.email || body.auth_key !== ACCOUNT.authKey) return fail(401, "invalid credentials");
      const device: Device = { id: `device-${this.devices.length + 1}`, refresh: this.nextToken("refresh"), revoked: false };
      this.devices.push(device);
      return json(this.tokens(device, true));
    }
    if (method === "POST" && path === "/auth/refresh") {
      const device = this.devices.find((d) => d.refresh === body.refresh_token);
      if (!device || device.revoked) return fail(401, "invalid refresh token");
      device.refresh = this.nextToken("refresh");
      return json(this.tokens(device, false));
    }

    // Everything below needs a live access token.
    if (!token || !this.accessTokens.has(token)) return fail(401, "invalid token");
    if (method === "POST" && path === "/auth/logout") {
      for (const device of this.devices) if (this.accessFor(device) === token) device.revoked = true;
      return new Response(null, { status: 204 });
    }
    if (method === "GET" && path === "/items") {
      const since = url.searchParams.get("since");
      const rows = [...this.items.values()]
        .filter((item) => !since || item.updated_at > since)
        .sort((a, b) => (a.updated_at < b.updated_at ? -1 : 1))
        .slice(0, this.pageSize);
      return json({ items: rows, cursor: rows.at(-1)?.updated_at ?? since ?? new Date(this.clock).toISOString() });
    }
    const put = /^\/items\/([^/]+)$/.exec(path);
    if (method === "PUT" && put) {
      const id = put[1] ?? "";
      if (this.putDelayMs) await new Promise((done) => setTimeout(done, this.putDelayMs));
      const existing = this.items.get(id);
      if (!existing) {
        if (body.base_version) return fail(409, { reason: "version_conflict", current: null });
        return json(this.store(id, body, 1));
      }
      if (body.base_version !== existing.version) {
        return fail(409, { reason: "version_conflict", current: existing });
      }
      return json(this.store(id, body, existing.version + 1));
    }
    return fail(404, "not found");
  };

  /** Puts an item on the server as another device would have. */
  seed(item: { id: string; item_type: string; ciphertext: string; nonce: string }, deleted = false): RawItem {
    const existing = this.items.get(item.id);
    return this.store(item.id, { ...item, deleted }, (existing?.version ?? 0) + 1);
  }

  /** The server's stamp on an item, in Unix seconds. */
  stampOf(id: string): number {
    return Date.parse(this.items.get(id)!.updated_at) / 1000;
  }

  /** Every access token stops working; refresh tokens still do. */
  expireAccessTokens(): void {
    this.accessTokens.clear();
  }

  /** A password change on another device: this device's refresh token no longer works. */
  revokeDevices(): void {
    for (const device of this.devices) device.revoked = true;
  }

  private store(id: string, body: { item_type: string; ciphertext: string; nonce: string; deleted: boolean }, version: number): RawItem {
    this.clock += 1000;
    const item: RawItem = {
      id,
      item_type: body.item_type,
      ciphertext: body.ciphertext,
      nonce: body.nonce,
      version,
      deleted: body.deleted,
      updated_at: new Date(this.clock).toISOString(),
    };
    this.items.set(id, item);
    return item;
  }

  private nextToken(kind: string): string {
    return `${kind}-${++this.counter}-${"x".repeat(16)}`;
  }

  private accessFor(device: Device): string | undefined {
    return [...this.accessTokens].find((token) => token.endsWith(`-for-${device.id}`));
  }

  private tokens(device: Device, withKey: boolean) {
    const claims = this.time === null ? "" : `.${btoa(JSON.stringify({ iat: this.time })).replace(/=+$/, "")}.`;
    const access = `${this.nextToken("access")}${claims}-for-${device.id}`;
    this.accessTokens.add(access);
    return {
      access_token: access,
      refresh_token: device.refresh,
      device_id: device.id,
      kdf_params: withKey ? ACCOUNT.kdf : null,
      wrapped_vault_key: withKey ? ACCOUNT.wrappedVaultKey : null,
      wrapped_nonce: withKey ? ACCOUNT.wrappedNonce : null,
    };
  }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function fail(status: number, detail: unknown): Response {
  return new Response(JSON.stringify({ detail }), { status, headers: { "Content-Type": "application/json" } });
}
