export type KdfParams = {
  version: number;
  algorithm: string;
  m_cost: number;
  t_cost: number;
  p_cost: number;
  salt: string | number[];
};

export type LoginPayload = {
  type: "login";
  schema_version?: number;
  name: string;
  username: string;
  password: string;
  urls: string[];
  notes: string;
};

export type RawItem = {
  id: string;
  item_type: string;
  ciphertext: string; // base64
  nonce: string; // base64
  version: number;
  deleted: boolean;
  updated_at: string;
};

export type DecryptedLogin = {
  id: string;
  name: string;
  username: string;
  password: string;
  urls: string[];
  notes: string;
  version?: number;
  updated_at: string;
};

export type VaultStatus = {
  unlocked: boolean;
  email: string | null;
  serverUrl: string;
  itemCount: number;
};

export type PendingLogin = {
  tabId?: number;
  username: string;
  password: string;
  hostname: string;
  origin: string;
  submittedUrl: string;
  actionType: "save" | "update";
  existingId?: string;
  timestamp: number;
};

export type ExtensionMessage =
  | { type: "GET_STATUS" }
  | { type: "UNLOCK"; email: string; masterPassword: string; serverUrl?: string }
  | { type: "LOCK" }
  | { type: "GET_MATCHING_LOGINS"; url: string }
  | { type: "SEARCH_LOGINS"; query: string }
  | { type: "SAVE_LOGIN"; name: string; username: string; password: string; url: string }
  | { type: "UPDATE_LOGIN"; id: string; password: string }
  | {
      type: "RECORD_PENDING_LOGIN";
      username: string;
      password: string;
      hostname: string;
      origin: string;
      url: string;
      actionType: "save" | "update";
      existingId?: string;
    }
  | { type: "GET_PENDING_LOGIN" }
  | { type: "CLEAR_PENDING_LOGIN" }
  | { type: "SYNC" };

export type ExtensionResponse<T = unknown> = {
  ok: boolean;
  data?: T;
  error?: string;
};
