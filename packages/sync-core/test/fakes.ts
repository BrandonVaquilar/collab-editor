import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { FILE_TEXT_KEY, MessageType } from "@collab/shared";
import type { Connection, DocStore } from "../src/ports.js";
import type { Room } from "../src/room.js";

let nextId = 0;

/**
 * A client Y.Doc wired to a Room through an in-memory Connection, speaking
 * the same protocol as y-websocket's client.
 */
export class FakeClient {
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  readonly closed: { code: number; reason: string }[] = [];
  readonly conn: Connection;
  private room: Room | null = null;

  constructor(userId: string, readOnly = false) {
    const self = this;
    this.conn = {
      id: `c${nextId++}`,
      userId,
      readOnly,
      send: (message) => self.receive(message),
      close: (code, reason) => {
        self.closed.push({ code, reason });
        self.room = null;
      },
    };
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === this || !this.room) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MessageType.Sync);
      syncProtocol.writeUpdate(encoder, update);
      this.room.handleMessage(this.conn, encoding.toUint8Array(encoder));
    });
    this.awareness.on("update", ({ added, updated, removed }: Record<string, number[]>, origin: unknown) => {
      if (origin === this || !this.room) return;
      const changed = [...(added ?? []), ...(updated ?? []), ...(removed ?? [])];
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MessageType.Awareness);
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed));
      this.room.handleMessage(this.conn, encoding.toUint8Array(encoder));
    });
  }

  /** Called after room.join(conn): sends our sync step 1, as y-websocket does on open. */
  attach(room: Room): void {
    this.room = room;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MessageType.Sync);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    room.handleMessage(this.conn, encoding.toUint8Array(encoder));
  }

  get text(): string {
    return this.doc.getText(FILE_TEXT_KEY).toString();
  }

  insert(index: number, text: string): void {
    this.doc.getText(FILE_TEXT_KEY).insert(index, text);
  }

  private receive(message: Uint8Array): void {
    const decoder = decoding.createDecoder(message);
    const type = decoding.readVarUint(decoder);
    if (type === MessageType.Sync) {
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, MessageType.Sync);
      syncProtocol.readSyncMessage(decoder, reply, this.doc, this);
      if (encoding.length(reply) > 1 && this.room) this.room.handleMessage(this.conn, encoding.toUint8Array(reply));
    } else if (type === MessageType.Awareness) {
      awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), this);
    }
  }
}

/** DocStore backed by a Map, recording every save. */
export class MemoryStore implements DocStore {
  readonly files = new Map<string, string>();
  readonly saves: { key: string; text: string }[] = [];
  loads = 0;
  failSaves = false;

  async load(key: string): Promise<string> {
    this.loads++;
    const text = this.files.get(key);
    if (text === undefined) throw new Error(`no such file: ${key}`);
    return text;
  }

  async save(key: string, text: string): Promise<void> {
    if (this.failSaves) throw new Error("disk full");
    this.saves.push({ key, text });
    this.files.set(key, text);
  }
}

export const silentLogger = { warn: () => {}, error: () => {} };
