import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { FILE_TEXT_KEY, MessageType } from "@collab/shared";
import type { Connection, DocStore, Logger, SnapshotStore } from "./ports.js";

/** Marks the transaction that loads the initial text, so it isn't saved straight back. */
const LOAD_ORIGIN = Symbol("load");

export interface RoomOptions {
  /** Save this long after the last edit (ms). */
  saveDelayMs?: number;
  logger?: Logger;
  /** Keeps CRDT identity across room restarts; see Snapshot. */
  snapshots?: SnapshotStore;
}

/**
 * One collaborative file. Owns the authoritative Y.Doc, the awareness state
 * (presence, cursors) and the sockets in the room; fans updates out to every
 * other socket and saves the text through the DocStore.
 *
 * Transport-agnostic: it talks to `Connection`s, never to `ws` directly.
 */
export class Room {
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  /** Each connection -> the awareness client ids it controls. */
  private readonly conns = new Map<Connection, Set<number>>();
  private readonly saveDelayMs: number;
  private readonly logger: Logger;
  private readonly snapshots: SnapshotStore | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private saving: Promise<void> = Promise.resolve();
  private destroyed = false;

  private constructor(
    readonly key: string,
    private readonly store: DocStore,
    options: RoomOptions,
  ) {
    this.saveDelayMs = options.saveDelayMs ?? 500;
    this.logger = options.logger ?? console;
    this.snapshots = options.snapshots;
    this.awareness.setLocalState(null); // the server has no cursor

    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === LOAD_ORIGIN) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MessageType.Sync);
      syncProtocol.writeUpdate(encoder, update);
      this.broadcast(encoding.toUint8Array(encoder), origin);
      this.scheduleSave();
    });

    this.awareness.on(
      "update",
      ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        const owned = this.ownedBy(origin);
        if (owned) {
          added.forEach((id) => owned.add(id));
          removed.forEach((id) => owned.delete(id));
        }
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MessageType.Awareness);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...added, ...updated, ...removed]),
        );
        this.broadcast(encoding.toUint8Array(encoder), null);
      },
    );
  }

  /** Creates the room and loads its text. Rejects if the store refuses. */
  static async open(key: string, store: DocStore, options: RoomOptions = {}): Promise<Room> {
    const room = new Room(key, store, options);
    const [text, snapshot] = await Promise.all([store.load(key), options.snapshots?.get(key) ?? null]);
    if (snapshot && snapshot.text === text) {
      Y.applyUpdate(room.doc, snapshot.state, LOAD_ORIGIN);
    } else {
      // First open, or the file changed on disk since: start from the file.
      room.doc.transact(() => room.doc.getText(FILE_TEXT_KEY).insert(0, text), LOAD_ORIGIN);
    }
    return room;
  }

  get size(): number {
    return this.conns.size;
  }

  get connections(): Connection[] {
    return [...this.conns.keys()];
  }

  get text(): string {
    return this.doc.getText(FILE_TEXT_KEY).toString();
  }

  join(conn: Connection): void {
    this.conns.set(conn, new Set());
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MessageType.Sync);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    conn.send(encoding.toUint8Array(encoder));
    this.sendAwarenessSnapshot(conn);
  }

  leave(conn: Connection): void {
    const owned = this.conns.get(conn);
    this.conns.delete(conn);
    if (owned && owned.size > 0) awarenessProtocol.removeAwarenessStates(this.awareness, [...owned], null);
  }

  handleMessage(conn: Connection, data: Uint8Array): void {
    if (!this.conns.has(conn)) return;
    const decoder = decoding.createDecoder(data);
    const type = decoding.readVarUint(decoder);

    switch (type) {
      case MessageType.Sync: {
        if (conn.readOnly && !isSyncStep1(data)) return; // drop edits from read-only sockets
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MessageType.Sync);
        // `conn` becomes the transaction origin, so its own update isn't echoed back.
        syncProtocol.readSyncMessage(decoder, encoder, this.doc, conn);
        if (encoding.length(encoder) > 1) conn.send(encoding.toUint8Array(encoder));
        break;
      }
      case MessageType.Awareness:
        awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), conn);
        break;
      case MessageType.QueryAwareness:
        this.sendAwarenessSnapshot(conn);
        break;
      default:
        break; // unknown type: ignore rather than crash the room
    }
  }

  /** Closes every socket that matches, e.g. a removed member's. */
  kick(match: (conn: Connection) => boolean, code: number, reason: string): void {
    for (const conn of [...this.conns.keys()]) {
      if (match(conn)) {
        this.leave(conn);
        conn.close(code, reason);
      }
    }
  }

  /** Saves now if anything changed since the last save. */
  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.dirty) return this.saving;
    this.dirty = false;
    const text = this.text;
    // Chain saves so an older text can never land after a newer one.
    this.saving = this.saving.then(() =>
      this.store.save(this.key, text).catch((err: unknown) => {
        this.dirty = true; // try again on the next edit or flush
        this.logger.error(`[${this.key}] save failed`, err);
      }),
    );
    return this.saving;
  }

  /** Saves, closes remaining sockets and frees the doc. */
  async destroy(code = 1001, reason = "room closed"): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    await this.flush();
    if (this.snapshots && !this.dirty) {
      // Only after a successful save, so the snapshot always matches the file.
      await this.snapshots
        .put(this.key, { state: Y.encodeStateAsUpdate(this.doc), text: this.text })
        .catch((err: unknown) => this.logger.warn(`[${this.key}] snapshot failed`, err));
    }
    for (const conn of [...this.conns.keys()]) conn.close(code, reason);
    this.conns.clear();
    this.awareness.destroy();
    this.doc.destroy();
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (this.destroyed) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.flush(), this.saveDelayMs);
  }

  private sendAwarenessSnapshot(conn: Connection): void {
    const states = this.awareness.getStates();
    if (states.size === 0) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MessageType.Awareness);
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...states.keys()]));
    conn.send(encoding.toUint8Array(encoder));
  }

  private broadcast(message: Uint8Array, except: unknown): void {
    for (const conn of this.conns.keys()) {
      if (conn !== except) conn.send(message);
    }
  }

  /** The awareness ids owned by the connection that caused an update, if any. */
  private ownedBy(origin: unknown): Set<number> | undefined {
    for (const [conn, owned] of this.conns) if (conn === origin) return owned;
    return undefined;
  }
}

/** True for a sync message whose sub-type is step 1 (a state-vector request, which never writes). */
function isSyncStep1(data: Uint8Array): boolean {
  const decoder = decoding.createDecoder(data);
  decoding.readVarUint(decoder); // MessageType.Sync
  return decoding.readVarUint(decoder) === syncProtocol.messageYjsSyncStep1;
}
