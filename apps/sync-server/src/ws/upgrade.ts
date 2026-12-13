import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { randomUUID } from "node:crypto";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import { CloseCode, parseRoomId } from "@collab/shared";
import type { Connection, RoomRegistry } from "@collab/sync-core";
import { WorkspacePathError, type WorkspaceRepository, type WorkspaceService, parseRelativePath } from "@collab/workspace-core";
import type { Authenticator } from "../auth/authenticator.js";
import { RoomRefused } from "../docStore.js";

const PING_INTERVAL_MS = 30_000;
/** Sockets connect to `/ws/<encoded room id>`. */
export const WS_PREFIX = "/ws/";

export interface UpgradeDeps {
  auth: Authenticator;
  service: WorkspaceService;
  registry: RoomRegistry;
  allowedOrigins: readonly string[];
  maxMessageBytes: number;
}

/** Wraps a `ws` socket as the transport-agnostic Connection the sync core expects. */
function toConnection(ws: WebSocket, userId: string, readOnly: boolean): Connection {
  return {
    id: randomUUID(),
    userId,
    readOnly,
    send: (message) => {
      if (ws.readyState === ws.OPEN) ws.send(message);
    },
    close: (code, reason) => ws.close(code, reason),
  };
}

function reject(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function toUint8Array(data: RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/**
 * Authenticates and authorizes a socket *before* accepting it, then joins the
 * file's room. Refusals after the handshake use CloseCode so the client can
 * tell "signed out" from "removed" from "file gone".
 */
export function createUpgradeHandler(deps: UpgradeDeps) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: deps.maxMessageBytes });

  const handle = async (req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith(WS_PREFIX)) return reject(socket, 404, "Not Found");

    // Browsers always send Origin on WebSocket handshakes; refusing foreign ones blocks cross-site hijacking.
    const origin = req.headers.origin;
    if (origin !== undefined && !deps.allowedOrigins.includes(origin)) return reject(socket, 403, "Forbidden");

    let roomKey: string;
    let workspaceId: string;
    try {
      const room = parseRoomId(decodeURIComponent(url.pathname.slice(WS_PREFIX.length)));
      if (!room) return reject(socket, 400, "Bad Request");
      workspaceId = room.workspaceId;
      // One canonical key per file, so "a.ts" and "a.ts/" can't become two rooms.
      roomKey = `${room.workspaceId}:${parseRelativePath(room.path).join("/")}`;
    } catch (err) {
      if (err instanceof URIError || err instanceof WorkspacePathError) return reject(socket, 400, "Bad Request");
      throw err;
    }

    const user = await deps.auth.fromRequest(req);
    if (!user) return reject(socket, 401, "Unauthorized");
    const read = await deps.service.can(user.id, workspaceId, "file.read");
    // Non-members and unknown workspaces look the same, so ids can't be probed.
    if (!read.allowed) return reject(socket, 404, "Not Found");
    const write = await deps.service.can(user.id, workspaceId, "file.write");

    wss.handleUpgrade(req, socket, head, (ws) => void onSocket(ws, roomKey, workspaceId, user.id, !write.allowed));
  };

  const onSocket = async (
    ws: WebSocket,
    roomKey: string,
    workspaceId: string,
    userId: string,
    readOnly: boolean,
  ): Promise<void> => {
    const conn = toConnection(ws, userId, readOnly);
    // Protocol errors (e.g. a message over maxPayload) close the socket; log instead of crashing.
    ws.on("error", (err) => console.warn(`[${roomKey}] socket error from ${userId}: ${err.message}`));
    // Buffer messages that arrive while the file loads, then replay them in order.
    const early: RawData[] = [];
    ws.on("message", (data: RawData) => early.push(data));

    let room;
    try {
      room = await deps.registry.join(roomKey, conn);
    } catch (err) {
      if (err instanceof RoomRefused) ws.close(err.closeCode, err.message);
      else {
        console.error(`[${roomKey}] could not open`, err);
        ws.close(1011, "Could not open file.");
      }
      return;
    }

    // Membership may have changed while the file was loading; the kick listener
    // only sees sockets already in a room, so check again now that this one is.
    const stillAllowed = await deps.service.can(userId, workspaceId, "file.read");
    if (!stillAllowed.allowed) {
      await deps.registry.leave(room, conn);
      ws.close(stillAllowed.reason === "ARCHIVED" ? CloseCode.Archived : CloseCode.Forbidden, "access revoked");
      return;
    }

    const deliver = (data: RawData) => {
      try {
        room.handleMessage(conn, toUint8Array(data));
      } catch (err) {
        // A malformed message from one client must not take down the room.
        console.warn(`[${roomKey}] bad message from ${userId}`, err);
      }
    };
    ws.removeAllListeners("message");
    ws.on("message", deliver);
    early.forEach(deliver);

    // Drop sockets that stop answering pings (closed laptops, dead networks).
    let alive = true;
    ws.on("pong", () => (alive = true));
    const pinger = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, PING_INTERVAL_MS);

    ws.on("close", () => {
      clearInterval(pinger);
      void deps.registry.leave(room, conn);
    });
    if (ws.readyState !== ws.OPEN) void deps.registry.leave(room, conn);
  };

  return {
    handle: (req: IncomingMessage, socket: Duplex, head: Buffer) =>
      handle(req, socket, head).catch((err: unknown) => {
        console.error("upgrade failed", err);
        reject(socket, 500, "Internal Server Error");
      }),
    close: () => wss.close(),
  };
}

/** Closes a removed member's sockets, and every socket of an archived workspace. */
export function kickOnMembershipChanges(repo: WorkspaceRepository, registry: RoomRegistry): () => void {
  const inWorkspace = (id: string) => (key: string) => key.startsWith(`${id}:`);
  const offRemoved = repo.onMemberRemoved(({ workspaceId, userId }) =>
    registry.kick(inWorkspace(workspaceId), (c) => c.userId === userId, CloseCode.Forbidden, "removed from workspace"),
  );
  const offArchived = repo.onWorkspaceArchived(({ workspaceId }) =>
    registry.kick(inWorkspace(workspaceId), () => true, CloseCode.Archived, "workspace archived"),
  );
  return () => {
    offRemoved();
    offArchived();
  };
}
