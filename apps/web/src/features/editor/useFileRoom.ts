import { useEffect, useState } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { CloseCode, formatRoomId, type PresenceUser } from "@collab/shared";

export type RoomStatus = "connecting" | "connected" | "disconnected";

/** Why the server closed the room for good (no point reconnecting). */
export type RoomClosedReason = "not-found" | "not-editable" | "forbidden" | "archived" | "signed-out";

const FINAL_CLOSES: Record<number, RoomClosedReason> = {
  [CloseCode.NotFound]: "not-found",
  [CloseCode.NotEditable]: "not-editable",
  [CloseCode.Forbidden]: "forbidden",
  [CloseCode.Archived]: "archived",
  [CloseCode.Unauthenticated]: "signed-out",
};

export interface FileRoom {
  ydoc: Y.Doc;
  provider: WebsocketProvider;
}

/** Same origin as the page; Vite proxies /ws to the sync server in development. */
function socketBase(): string {
  const scheme = window.location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${window.location.host}/ws`;
}

/**
 * Joins one file's room. The Y.Doc and socket are created inside an effect so
 * React StrictMode's double mount destroys the first pair instead of leaking it.
 */
export function useFileRoom(workspaceId: string, path: string, user: PresenceUser) {
  const [room, setRoom] = useState<FileRoom | null>(null);
  const [closed, setClosed] = useState<RoomClosedReason | null>(null);

  useEffect(() => {
    setClosed(null);
    const ydoc = new Y.Doc();
    const roomId = encodeURIComponent(formatRoomId({ workspaceId, path }));
    const provider = new WebsocketProvider(socketBase(), roomId, ydoc);
    // y-codemirror.next draws remote selections with `colorLight`.
    provider.awareness.setLocalStateField("user", { ...user, colorLight: `${user.color}33` });

    const onClose = (event: CloseEvent | null) => {
      const reason = event ? FINAL_CLOSES[event.code] : undefined;
      if (reason) {
        provider.shouldConnect = false; // stop y-websocket's automatic reconnect
        setClosed(reason);
      }
    };
    provider.on("connection-close", onClose);
    setRoom({ ydoc, provider });

    return () => {
      provider.off("connection-close", onClose);
      provider.destroy();
      ydoc.destroy();
      setRoom(null);
    };
  }, [workspaceId, path, user]);

  return { room, closed };
}

export function useRoomStatus(provider: WebsocketProvider | undefined): RoomStatus {
  const [status, setStatus] = useState<RoomStatus>("connecting");
  useEffect(() => {
    if (!provider) return;
    setStatus(provider.wsconnected ? "connected" : "connecting");
    const onStatus = (e: { status: RoomStatus }) => setStatus(e.status);
    provider.on("status", onStatus);
    return () => provider.off("status", onStatus);
  }, [provider]);
  return status;
}

/** Everyone in the room, read from Yjs awareness (one entry per tab). */
export function usePeople(provider: WebsocketProvider | undefined): Array<PresenceUser & { clientId: number }> {
  const [people, setPeople] = useState<Array<PresenceUser & { clientId: number }>>([]);
  useEffect(() => {
    if (!provider) return setPeople([]);
    const { awareness } = provider;
    const update = () => {
      const list: Array<PresenceUser & { clientId: number }> = [];
      awareness.getStates().forEach((state, clientId) => {
        const u = state.user as PresenceUser | undefined;
        if (u) list.push({ ...u, clientId });
      });
      setPeople(list);
    };
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [provider]);
  return people;
}
