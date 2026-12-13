import type { Connection, DocStore, Logger } from "./ports.js";
import { Room, type RoomOptions } from "./room.js";

/**
 * All open rooms. Opens a room on first join (concurrent joins share one
 * load), and saves and frees it when the last socket leaves.
 *
 * Swap this for a Redis-backed registry to run several server instances.
 */
export class RoomRegistry {
  private readonly rooms = new Map<string, Room>();
  private readonly opening = new Map<string, Promise<Room>>();
  private readonly logger: Logger;

  constructor(
    private readonly store: DocStore,
    private readonly options: RoomOptions = {},
  ) {
    this.logger = options.logger ?? console;
  }

  get size(): number {
    return this.rooms.size;
  }

  get connectionCount(): number {
    let n = 0;
    for (const room of this.rooms.values()) n += room.size;
    return n;
  }

  get(key: string): Room | undefined {
    return this.rooms.get(key);
  }

  /** Opens (or reuses) the room and adds the connection. Rejects if the store refuses the room. */
  async join(key: string, conn: Connection): Promise<Room> {
    const room = await this.open(key);
    room.join(conn);
    return room;
  }

  async leave(room: Room, conn: Connection): Promise<void> {
    room.leave(conn);
    if (room.size === 0 && this.rooms.get(room.key) === room) {
      this.rooms.delete(room.key);
      await room.destroy();
    }
  }

  /** Closes matching sockets in every room whose key matches `keyMatch`. */
  kick(keyMatch: (key: string) => boolean, connMatch: (conn: Connection) => boolean, code: number, reason: string): void {
    for (const room of this.rooms.values()) {
      if (keyMatch(room.key)) room.kick(connMatch, code, reason);
    }
    void this.closeEmpty();
  }

  /** Saves and closes rooms, e.g. after a file was renamed or deleted under them. */
  async closeRooms(keyMatch: (key: string) => boolean, code: number, reason: string): Promise<void> {
    const closing: Promise<void>[] = [];
    for (const [key, room] of this.rooms) {
      if (!keyMatch(key)) continue;
      this.rooms.delete(key);
      closing.push(room.destroy(code, reason));
    }
    await Promise.all(closing);
  }

  async closeAll(): Promise<void> {
    await this.closeRooms(() => true, 1001, "server shutting down");
  }

  private async open(key: string): Promise<Room> {
    const existing = this.rooms.get(key);
    if (existing) return existing;
    const pending = this.opening.get(key);
    if (pending) return pending;

    const promise = Room.open(key, this.store, { ...this.options, logger: this.logger })
      .then((room) => {
        this.rooms.set(key, room);
        return room;
      })
      .finally(() => this.opening.delete(key));
    this.opening.set(key, promise);
    return promise;
  }

  private async closeEmpty(): Promise<void> {
    for (const [key, room] of this.rooms) {
      if (room.size > 0) continue;
      this.rooms.delete(key);
      await room.destroy();
    }
  }
}
