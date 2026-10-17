import { useEffect, useState } from "react";
import { generatePassword } from "../lib/crypto";
import type { DecryptedLogin, ExtensionResponse, VaultStatus } from "../lib/types";

export function Popup() {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [email, setEmail] = useState("");
  const [masterPassword, setMasterPassword] = useState("");
  const [serverUrl, setServerUrl] = useState("http://127.0.0.1:8000");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"tab" | "all" | "generator">("tab");
  const [currentUrl, setCurrentUrl] = useState("");
  const [tabLogins, setTabLogins] = useState<DecryptedLogin[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<DecryptedLogin[]>([]);
  const [generatedPassword, setGeneratedPassword] = useState(() => generatePassword(20));
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Check initial vault status
  useEffect(() => {
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;

    chrome.runtime.sendMessage({ type: "GET_STATUS" }, (res: ExtensionResponse<VaultStatus>) => {
      if (res?.ok && res.data) {
        setStatus(res.data);
        if (res.data.email) setEmail(res.data.email);
        if (res.data.serverUrl) setServerUrl(res.data.serverUrl);

        if (res.data.unlocked) {
          chrome.runtime.sendMessage({ type: "SYNC" }, (syncRes: ExtensionResponse<{ count: number }>) => {
            if (syncRes?.ok && syncRes.data) {
              setStatus((prev) => (prev ? { ...prev, itemCount: syncRes.data?.count ?? prev.itemCount } : null));
              if (chrome.tabs?.query) {
                chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                  const url = tabs[0]?.url || "";
                  if (url) {
                    chrome.runtime.sendMessage(
                      { type: "GET_MATCHING_LOGINS", url },
                      (matchRes: ExtensionResponse<DecryptedLogin[]>) => {
                        if (matchRes?.ok && matchRes.data) {
                          setTabLogins(matchRes.data);
                        }
                      }
                    );
                  }
                });
              }
            }
          });
        }
      }
    });

    if (chrome.tabs?.query) {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const url = tabs[0]?.url || "";
        setCurrentUrl(url);
      });
    }
  }, []);

  // Fetch logins for current tab
  useEffect(() => {
    if (!status?.unlocked || !currentUrl) return;
    chrome.runtime.sendMessage(
      { type: "GET_MATCHING_LOGINS", url: currentUrl },
      (res: ExtensionResponse<DecryptedLogin[]>) => {
        if (res?.ok && res.data) {
          setTabLogins(res.data);
        }
      }
    );
  }, [status?.unlocked, currentUrl]);

  // Handle searching all logins
  useEffect(() => {
    if (!status?.unlocked) return;
    chrome.runtime.sendMessage(
      { type: "SEARCH_LOGINS", query: searchQuery },
      (res: ExtensionResponse<DecryptedLogin[]>) => {
        if (res?.ok && res.data) {
          setSearchResults(res.data);
        }
      }
    );
  }, [status?.unlocked, searchQuery]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res: ExtensionResponse<{ count: number }> = await chrome.runtime.sendMessage({
        type: "UNLOCK",
        email,
        masterPassword,
        serverUrl,
      });

      if (!res.ok) {
        setError(res.error || "Unlock failed");
        return;
      }

      setStatus({
        unlocked: true,
        email,
        serverUrl,
        itemCount: res.data?.count || 0,
      });
      setMasterPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unlock failed");
    } finally {
      setLoading(false);
    }
  };

  const handleLock = async () => {
    await chrome.runtime.sendMessage({ type: "LOCK" });
    setStatus((prev) => (prev ? { ...prev, unlocked: false } : null));
  };

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res: ExtensionResponse<{ count: number }> = await chrome.runtime.sendMessage({ type: "SYNC" });
      if (res?.ok && res.data) {
        setStatus((prev) => (prev ? { ...prev, itemCount: res.data?.count ?? prev.itemCount } : null));
        if (currentUrl) {
          chrome.runtime.sendMessage(
            { type: "GET_MATCHING_LOGINS", url: currentUrl },
            (matchRes: ExtensionResponse<DecryptedLogin[]>) => {
              if (matchRes?.ok && matchRes.data) {
                setTabLogins(matchRes.data);
              }
            }
          );
        }
        chrome.runtime.sendMessage(
          { type: "SEARCH_LOGINS", query: searchQuery },
          (searchRes: ExtensionResponse<DecryptedLogin[]>) => {
            if (searchRes?.ok && searchRes.data) {
              setSearchResults(searchRes.data);
            }
          }
        );
      }
    } finally {
      setSyncing(false);
    }
  };

  const copyToClipboard = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 1500);
  };

  const handleFill = (login: DecryptedLogin) => {
    if (!chrome.tabs?.query) return;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTabId = tabs[0]?.id;
      if (!activeTabId) return;

      chrome.scripting?.executeScript({
        target: { tabId: activeTabId },
        func: (username, password) => {
          const pass = document.querySelector<HTMLInputElement>('input[type="password"]');
          const user = pass?.form?.querySelector<HTMLInputElement>(
            'input[type="text"], input[type="email"], input[name*="user"], input[name*="login"]'
          ) || document.querySelector<HTMLInputElement>(
            'input[type="text"], input[type="email"]'
          );

          if (user && username) {
            user.value = username;
            user.dispatchEvent(new Event("input", { bubbles: true }));
            user.dispatchEvent(new Event("change", { bubbles: true }));
          }
          if (pass && password) {
            pass.value = password;
            pass.dispatchEvent(new Event("input", { bubbles: true }));
            pass.dispatchEvent(new Event("change", { bubbles: true }));
          }
        },
        args: [login.username, login.password],
      });
    });
  };

  return (
    <div className="popup-container">
      <header className="popup-header">
        <div className="popup-title">
          <span className="popup-title-icon">🛡️</span>
          <span>MyVault</span>
        </div>
        {status?.unlocked && (
          <div style={{ display: "flex", gap: "6px" }}>
            <button
              type="button"
              className="sync-btn"
              onClick={() => void handleSync()}
              disabled={syncing}
              title="Sync with server"
            >
              {syncing ? "Syncing..." : "🔄 Sync"}
            </button>
            <button type="button" className="lock-btn" onClick={handleLock}>
              🔒 Lock
            </button>
          </div>
        )}
      </header>

      {!status?.unlocked ? (
        <form className="auth-panel" onSubmit={handleUnlock}>
          <div className="form-group">
            <label htmlFor="popup-email" className="label">
              Account Email
            </label>
            <input
              id="popup-email"
              type="email"
              className="input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="user@example.com"
              required
              autoFocus
            />
          </div>

          <div className="form-group">
            <label htmlFor="popup-password" className="label">
              Master Password
            </label>
            <input
              id="popup-password"
              type="password"
              className="input"
              value={masterPassword}
              onChange={(e) => setMasterPassword(e.target.value)}
              placeholder="••••••••••••"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="popup-server" className="label">
              Sync Server
            </label>
            <input
              id="popup-server"
              type="url"
              className="input"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="http://127.0.0.1:8000"
              required
            />
          </div>

          {error && <div className="error-banner">{error}</div>}

          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? "Deriving & Decrypting..." : "Unlock Vault"}
          </button>
        </form>
      ) : (
        <>
          <nav className="tab-strip" role="tablist">
            <button
              type="button"
              className={`tab-btn${tab === "tab" ? " is-active" : ""}`}
              onClick={() => setTab("tab")}
            >
              This Page ({tabLogins.length})
            </button>
            <button
              type="button"
              className={`tab-btn${tab === "all" ? " is-active" : ""}`}
              onClick={() => setTab("all")}
            >
              All Items ({status.itemCount})
            </button>
            <button
              type="button"
              className={`tab-btn${tab === "generator" ? " is-active" : ""}`}
              onClick={() => setTab("generator")}
            >
              Generator
            </button>
          </nav>

          <main className="vault-body">
            {tab === "tab" && (
              <>
                <div className="section-title">Matching Logins</div>
                {tabLogins.length === 0 ? (
                  <div className="empty-state">No saved logins match this website.</div>
                ) : (
                  <div className="item-list">
                    {tabLogins.map((item) => (
                      <div key={item.id} className="login-card">
                        <div className="login-card-header">
                          <span className="login-name">{item.name}</span>
                          <span className="login-user">{item.username}</span>
                        </div>
                        <div className="login-actions">
                          <button
                            type="button"
                            className="btn-action btn-fill"
                            onClick={() => handleFill(item)}
                          >
                            Autofill
                          </button>
                          <button
                            type="button"
                            className="btn-action"
                            onClick={() => copyToClipboard(item.username, `user-${item.id}`)}
                          >
                            {copiedField === `user-${item.id}` ? "Copied!" : "Copy User"}
                          </button>
                          <button
                            type="button"
                            className="btn-action"
                            onClick={() => copyToClipboard(item.password, `pass-${item.id}`)}
                          >
                            {copiedField === `pass-${item.id}` ? "Copied!" : "Copy Pass"}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {tab === "all" && (
              <>
                <input
                  type="search"
                  className="input"
                  placeholder="Search logins..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <div className="item-list">
                  {searchResults.map((item) => (
                    <div key={item.id} className="login-card">
                      <div className="login-card-header">
                        <span className="login-name">{item.name}</span>
                        <span className="login-user">{item.username}</span>
                      </div>
                      <div className="login-actions">
                        <button
                          type="button"
                          className="btn-action"
                          onClick={() => copyToClipboard(item.username, `user-${item.id}`)}
                        >
                          {copiedField === `user-${item.id}` ? "Copied!" : "Copy User"}
                        </button>
                        <button
                          type="button"
                          className="btn-action"
                          onClick={() => copyToClipboard(item.password, `pass-${item.id}`)}
                        >
                          {copiedField === `pass-${item.id}` ? "Copied!" : "Copy Pass"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {tab === "generator" && (
              <div className="generator-panel">
                <div className="section-title">Password Generator</div>
                <div className="generated-password-box">{generatedPassword}</div>
                <div className="login-actions">
                  <button
                    type="button"
                    className="btn-action"
                    onClick={() => setGeneratedPassword(generatePassword(20))}
                  >
                    Regenerate
                  </button>
                  <button
                    type="button"
                    className="btn-action btn-fill"
                    onClick={() => copyToClipboard(generatedPassword, "gen")}
                  >
                    {copiedField === "gen" ? "Copied!" : "Copy Password"}
                  </button>
                </div>
              </div>
            )}
          </main>
        </>
      )}
    </div>
  );
}
