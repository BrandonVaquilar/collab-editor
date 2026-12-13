import type { Snapshot, SnapshotStore } from "./ports.js";

/**
 * Keeps the most recently closed rooms' snapshots in memory (LRU). Survives
 * reconnects, not server restarts; a persistent store replaces it in step 4.
 */
export class MemorySnapshotStore implements SnapshotStore {
  private readonly entries = new Map<string, Snapshot>();

  constructor(private readonly capacity = 500) {}

  async get(roomKey: string): Promise<Snapshot | null> {
    const hit = this.entries.get(roomKey);
    if (!hit) return null;
    this.entries.delete(roomKey); // move to most-recent
    this.entries.set(roomKey, hit);
    return hit;
  }

  async put(roomKey: string, snapshot: Snapshot): Promise<void> {
    this.entries.delete(roomKey);
    this.entries.set(roomKey, snapshot);
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  async delete(roomKey: string): Promise<void> {
    this.entries.delete(roomKey);
  }
}
