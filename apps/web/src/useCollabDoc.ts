import { useEffect, useState } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import type { PresenceUser } from "@collab/shared";

const SYNC_URL = import.meta.env.VITE_SYNC_URL ?? "ws://localhost:1234";

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

export interface CollabDoc {
  ydoc: Y.Doc;
  provider: WebsocketProvider;
}

/**
 * Creates the Y.Doc and the WebSocket connection inside an effect, so React
 * StrictMode's double mount cleanly destroys the first pair instead of leaking it.
 */
export function useCollabDoc(docId: string): CollabDoc | null {
  const [collab, setCollab] = useState<CollabDoc | null>(null);

  useEffect(() => {
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(SYNC_URL, docId, ydoc);
    setCollab({ ydoc, provider });
    return () => {
      provider.destroy();
      ydoc.destroy();
      setCollab(null);
    };
  }, [docId]);

  return collab;
}

export function useConnectionStatus(provider: WebsocketProvider): ConnectionStatus {
  const [status, setStatus] = useState<ConnectionStatus>(
    provider.wsconnected ? "connected" : "connecting",
  );
  useEffect(() => {
    const onStatus = (e: { status: ConnectionStatus }) => setStatus(e.status);
    provider.on("status", onStatus);
    return () => provider.off("status", onStatus);
  }, [provider]);
  return status;
}

/** Everyone currently in the document, read from Yjs awareness. */
export function useOnlineUsers(provider: WebsocketProvider): Array<PresenceUser & { id: number }> {
  const [users, setUsers] = useState<Array<PresenceUser & { id: number }>>([]);
  useEffect(() => {
    const { awareness } = provider;
    const update = () => {
      const list: Array<PresenceUser & { id: number }> = [];
      awareness.getStates().forEach((state, id) => {
        const user = state.user as PresenceUser | undefined;
        if (user) list.push({ id, ...user });
      });
      setUsers(list);
    };
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [provider]);
  return users;
}
