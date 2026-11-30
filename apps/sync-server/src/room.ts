import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { WebSocket } from "ws";
import { MessageType } from "@collab/shared";

/**
 * One Room per document. It owns the authoritative Y.Doc in memory, the
 * awareness state (who is online, cursors), and the set of open sockets.
 *
 * Step 1 keeps documents in memory only; persistence to Postgres comes later.
 */
export class Room {
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  /** Each socket -> the awareness client ids it controls, so we can clear them on disconnect. */
  private readonly conns = new Map<WebSocket, Set<number>>();

  constructor(readonly name: string) {
    // The server has no cursor of its own.
    this.awareness.setLocalState(null);

    // Fan every document change out to everyone except the sender.
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MessageType.Sync);
      syncProtocol.writeUpdate(encoder, update);
      this.broadcast(encoding.toUint8Array(encoder), origin);
    });

    this.awareness.on(
      "update",
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        // Remember which awareness ids belong to which socket.
        if (origin instanceof WebSocket) {
          const owned = this.conns.get(origin);
          if (owned) {
            added.forEach((id) => owned.add(id));
            removed.forEach((id) => owned.delete(id));
          }
        }
        const changed = [...added, ...updated, ...removed];
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MessageType.Awareness);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed),
        );
        this.broadcast(encoding.toUint8Array(encoder), null);
      },
    );
  }

  get size(): number {
    return this.conns.size;
  }

  join(ws: WebSocket): void {
    this.conns.set(ws, new Set());

    // Start the handshake: send our state vector so the client can send what we're missing.
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MessageType.Sync);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    send(ws, encoding.toUint8Array(encoder));

    this.sendAwarenessSnapshot(ws);
  }

  leave(ws: WebSocket): void {
    const owned = this.conns.get(ws);
    this.conns.delete(ws);
    if (owned && owned.size > 0) {
      // Removes their cursor for everyone else.
      awarenessProtocol.removeAwarenessStates(this.awareness, [...owned], null);
    }
  }

  handleMessage(ws: WebSocket, data: Uint8Array): void {
    const decoder = decoding.createDecoder(data);
    const type = decoding.readVarUint(decoder);

    switch (type) {
      case MessageType.Sync: {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MessageType.Sync);
        // Handles step 1 (reply with step 2), step 2 and updates. `ws` becomes the
        // transaction origin, so the update listener won't echo it back.
        syncProtocol.readSyncMessage(decoder, encoder, this.doc, ws);
        // Only reply if readSyncMessage wrote something past the type byte.
        if (encoding.length(encoder) > 1) send(ws, encoding.toUint8Array(encoder));
        break;
      }
      case MessageType.Awareness: {
        awarenessProtocol.applyAwarenessUpdate(
          this.awareness,
          decoding.readVarUint8Array(decoder),
          ws,
        );
        break;
      }
      case MessageType.QueryAwareness: {
        this.sendAwarenessSnapshot(ws);
        break;
      }
      default:
        // Unknown message type: ignore rather than crash the room.
        break;
    }
  }

  destroy(): void {
    for (const ws of this.conns.keys()) ws.close();
    this.conns.clear();
    this.awareness.destroy();
    this.doc.destroy();
  }

  private sendAwarenessSnapshot(ws: WebSocket): void {
    const states = this.awareness.getStates();
    if (states.size === 0) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MessageType.Awareness);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...states.keys()]),
    );
    send(ws, encoding.toUint8Array(encoder));
  }

  private broadcast(message: Uint8Array, except: unknown): void {
    for (const ws of this.conns.keys()) {
      if (ws !== except) send(ws, message);
    }
  }
}

function send(ws: WebSocket, message: Uint8Array): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(message, (err) => {
    if (err) ws.terminate();
  });
}
