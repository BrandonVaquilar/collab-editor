import http from "node:http";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import { DEFAULT_SYNC_PORT, isValidDocId } from "@collab/shared";
import { Room } from "./room.js";

const PORT = Number(process.env.PORT ?? DEFAULT_SYNC_PORT);
// Loopback only by default; a reverse proxy will front this in production.
const HOST = process.env.HOST ?? "127.0.0.1";
const PING_INTERVAL_MS = 30_000;

const rooms = new Map<string, Room>();

function getRoom(name: string): Room {
  let room = rooms.get(name);
  if (!room) {
    room = new Room(name);
    rooms.set(name, room);
  }
  return room;
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    const connections = [...rooms.values()].reduce((n, r) => n + r.size, 0);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, connections }));
    return;
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ noServer: true });

// y-websocket's client connects to `${serverUrl}/${docId}`.
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const docId = decodeURIComponent(url.pathname.slice(1));
  if (!isValidDocId(docId)) {
    socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    socket.destroy();
    return;
  }
  // TODO(step 2): verify the auth token and the user's access to docId here.
  wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, docId));
});

function onConnection(ws: WebSocket, docId: string): void {
  const room = getRoom(docId);
  let alive = true;

  ws.on("pong", () => {
    alive = true;
  });

  ws.on("message", (data: RawData) => {
    try {
      room.handleMessage(ws, toUint8Array(data));
    } catch (err) {
      // A malformed message from one client must not take down the room.
      console.error(`[${docId}] bad message`, err);
    }
  });

  // Drop sockets that stop answering pings (closed laptops, dead networks).
  const pinger = setInterval(() => {
    if (!alive) {
      ws.terminate();
      return;
    }
    alive = false;
    ws.ping();
  }, PING_INTERVAL_MS);

  ws.on("close", () => {
    clearInterval(pinger);
    room.leave(ws);
    console.log(`[${docId}] left  (${room.size} connected)`);
    // Documents stay in memory until restart; persistence arrives in step 3.
  });

  room.join(ws);
  console.log(`[${docId}] joined (${room.size} connected)`);
}

function toUint8Array(data: RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

server.listen(PORT, HOST, () => {
  console.log(`sync server listening on ws://${HOST}:${PORT}`);
});

function shutdown(): void {
  for (const room of rooms.values()) room.destroy();
  wss.close();
  server.close(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
