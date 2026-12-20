import { useCallback, useEffect, useRef, useState } from "react";

import { encodeBase64, decodeBase64 } from "../../lib/base64";
import {
  api,
  onSshClosed,
  onSshConnected,
  onSshHostKeyMismatch,
  onSshHostKeyUnknown,
  onSshLatency,
  onSshOutput,
  type ItemIndexEntry,
  type SshHostKeyPrompt,
} from "../../lib/ipc";

export type SessionStatus = "connecting" | "open" | "closed";

export type TerminalSession = {
  id: string;
  /** The ssh_host item this session connects to. */
  hostId: string;
  title: string;
  status: SessionStatus;
  reason?: string;
  /** When the session was started, then when it connected, in ms since the epoch. */
  startedAt: number;
  cols?: number;
  rows?: number;
  /** Round trip to the server in ms, as last measured by the core; unknown until the first check. */
  latencyMs?: number;
};

export type HostKeyPromptState = {
  kind: "unknown" | "mismatch";
  prompt: SshHostKeyPrompt;
};

type Writer = (data: Uint8Array) => void;

export function useSessions() {
  const [sessions, setSessions] = useState<TerminalSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hostKeyPrompt, setHostKeyPrompt] = useState<HostKeyPromptState | null>(null);

  const writers = useRef(new Map<string, Writer>());
  const buffers = useRef(new Map<string, Uint8Array[]>());

  useEffect(() => {
    const listeners = [
      onSshOutput(({ session_id, data }) => {
        const bytes = decodeBase64(data);
        const writer = writers.current.get(session_id);
        if (writer) {
          writer(bytes);
          return;
        }
        const pending = buffers.current.get(session_id) ?? [];
        pending.push(bytes);
        buffers.current.set(session_id, pending);
      }),
      onSshConnected(({ session_id }) => {
        setSessions((current) =>
          current.map((session) =>
            session.id === session_id && session.status === "connecting"
              ? { ...session, status: "open", startedAt: Date.now() }
              : session,
          ),
        );
      }),
      onSshLatency(({ session_id, millis }) => {
        setSessions((current) =>
          current.map((session) =>
            session.id === session_id && session.status === "open"
              ? { ...session, latencyMs: millis }
              : session,
          ),
        );
      }),
      onSshClosed(({ session_id, reason }) => {
        setSessions((current) =>
          current.map((session) =>
            session.id === session_id
              ? { ...session, status: "closed", reason, latencyMs: undefined }
              : session,
          ),
        );
        writers.current.delete(session_id);
        buffers.current.delete(session_id);
      }),
      onSshHostKeyUnknown((prompt) => setHostKeyPrompt({ kind: "unknown", prompt })),
      onSshHostKeyMismatch((prompt) => setHostKeyPrompt({ kind: "mismatch", prompt })),
    ];
    return () => {
      for (const listener of listeners) {
        listener.then((unlisten) => unlisten());
      }
    };
  }, []);

  const connect = useCallback(async (host: Pick<ItemIndexEntry, "id" | "name">) => {
    const id = await api.sshConnect(host.id);
    setSessions((current) => [
      ...current,
      { id, hostId: host.id, title: host.name, status: "connecting", startedAt: Date.now() },
    ]);
    setActiveId(id);
    return id;
  }, []);

  const write = useCallback((id: string, bytes: Uint8Array) => {
    void api.terminalWrite(id, encodeBase64(bytes));
  }, []);

  const resize = useCallback((id: string, cols: number, rows: number) => {
    void api.terminalResize(id, cols, rows);
    setSessions((current) =>
      current.map((session) => (session.id === id ? { ...session, cols, rows } : session)),
    );
  }, []);

  const disconnect = useCallback((id: string) => {
    void api.terminalDisconnect(id);
    setSessions((current) =>
      current.map((session) =>
        session.id === id ? { ...session, status: "closed", reason: "disconnected" } : session,
      ),
    );
  }, []);

  const close = useCallback((id: string) => {
    writers.current.delete(id);
    buffers.current.delete(id);
    setSessions((current) => current.filter((session) => session.id !== id));
    setActiveId((current) => (current === id ? null : current));
  }, []);

  /** Replaces a closed session with a fresh connection to the same host. */
  const reconnect = useCallback(
    async (id: string) => {
      const previous = sessions.find((session) => session.id === id);
      if (!previous) return null;
      close(id);
      return connect({ id: previous.hostId, name: previous.title });
    },
    [sessions, close, connect],
  );

  const closeClosed = useCallback(() => {
    const closedIds = new Set(
      sessions.filter((session) => session.status === "closed").map((session) => session.id),
    );
    for (const id of closedIds) {
      writers.current.delete(id);
      buffers.current.delete(id);
    }
    setSessions((current) => current.filter((session) => session.status !== "closed"));
    setActiveId((current) => (current && closedIds.has(current) ? null : current));
  }, [sessions]);

  const respondHostKey = useCallback(
    async (accept: boolean, remember: boolean) => {
      const current = hostKeyPrompt;
      setHostKeyPrompt(null);
      if (!current) return;
      await api.sshRespondHostkey(current.prompt.session_id, accept, remember);
    },
    [hostKeyPrompt],
  );

  const clearHostKeyPrompt = useCallback(() => setHostKeyPrompt(null), []);

  const registerWriter = useCallback((id: string, writer: Writer) => {
    writers.current.set(id, writer);
    const pending = buffers.current.get(id);
    if (pending) {
      for (const chunk of pending) writer(chunk);
      buffers.current.delete(id);
    }
  }, []);

  const unregisterWriter = useCallback((id: string) => {
    writers.current.delete(id);
  }, []);

  return {
    sessions,
    activeId,
    setActiveId,
    hostKeyPrompt,
    connect,
    write,
    resize,
    disconnect,
    close,
    reconnect,
    closeClosed,
    respondHostKey,
    clearHostKeyPrompt,
    registerWriter,
    unregisterWriter,
  };
}
