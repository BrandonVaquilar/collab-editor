import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomRegistry } from "../src/registry.js";
import { FakeClient, MemoryStore, silentLogger } from "./fakes.js";

let store: MemoryStore;
let registry: RoomRegistry;

beforeEach(() => {
  vi.useFakeTimers();
  store = new MemoryStore();
  store.files.set("w1:a.ts", "const a = 1;\n");
  registry = new RoomRegistry(store, { saveDelayMs: 100, logger: silentLogger });
});
afterEach(() => vi.useRealTimers());

async function connect(userId: string, key = "w1:a.ts", readOnly = false): Promise<FakeClient> {
  const client = new FakeClient(userId, readOnly);
  const room = await registry.join(key, client.conn);
  client.attach(room);
  return client;
}

describe("Room", () => {
  it("loads the file text into a new joiner's doc", async () => {
    const a = await connect("alice");
    expect(a.text).toBe("const a = 1;\n");
  });

  it("converges concurrent edits from two clients", async () => {
    const a = await connect("alice");
    const b = await connect("bob");
    a.insert(0, "// A\n");
    b.insert(b.text.length, "// B\n");
    expect(a.text).toBe(b.text);
    expect(a.text).toContain("// A");
    expect(a.text).toContain("// B");
  });

  it("loads each file once even when joins race", async () => {
    await Promise.all([connect("alice"), connect("bob"), connect("carol")]);
    expect(store.loads).toBe(1);
    expect(registry.get("w1:a.ts")?.size).toBe(3);
  });

  it("saves debounced after edits, not on load", async () => {
    const a = await connect("alice");
    await vi.advanceTimersByTimeAsync(500);
    expect(store.saves).toHaveLength(0);

    a.insert(0, "x");
    a.insert(1, "y");
    await vi.advanceTimersByTimeAsync(50);
    expect(store.saves).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(store.saves).toEqual([{ key: "w1:a.ts", text: "xyconst a = 1;\n" }]);
  });

  it("saves and frees the room when the last client leaves", async () => {
    const a = await connect("alice");
    a.insert(0, "z");
    const room = registry.get("w1:a.ts")!;
    await registry.leave(room, a.conn);
    expect(store.files.get("w1:a.ts")).toBe("zconst a = 1;\n");
    expect(registry.size).toBe(0);
  });

  it("drops edits from read-only sockets but still sends them updates", async () => {
    const writer = await connect("leader");
    const reader = await connect("viewer", "w1:a.ts", true);
    reader.insert(0, "HACK ");
    expect(writer.text).not.toContain("HACK");
    expect(registry.get("w1:a.ts")!.text).not.toContain("HACK");

    writer.insert(0, "ok ");
    // The reader keeps its own dropped edit locally (the UI is read-only), but receives everyone else's.
    expect(reader.text).toContain("ok const a = 1;");
  });

  it("shares awareness and clears it when a client leaves", async () => {
    const a = await connect("alice");
    const b = await connect("bob");
    a.awareness.setLocalStateField("user", { id: "alice", name: "Alice", color: "#f00" });
    expect(b.awareness.getStates().get(a.doc.clientID)?.user).toMatchObject({ name: "Alice" });

    await registry.leave(registry.get("w1:a.ts")!, a.conn);
    expect(b.awareness.getStates().has(a.doc.clientID)).toBe(false);
  });

  it("kicks one user's sockets in one workspace only", async () => {
    store.files.set("w2:b.ts", "");
    const aliceW1 = await connect("alice");
    const bobW1 = await connect("bob");
    const aliceW2 = await connect("alice", "w2:b.ts");
    registry.kick((key) => key.startsWith("w1:"), (c) => c.userId === "alice", 4403, "removed");

    expect(aliceW1.closed).toEqual([{ code: 4403, reason: "removed" }]);
    expect(bobW1.closed).toEqual([]);
    expect(aliceW2.closed).toEqual([]);
  });

  it("refuses a room the store can't load", async () => {
    await expect(connect("alice", "w1:missing.ts")).rejects.toThrow(/no such file/);
    expect(registry.size).toBe(0);
  });

  it("keeps the change and retries when a save fails", async () => {
    const a = await connect("alice");
    store.failSaves = true;
    a.insert(0, "1");
    await vi.advanceTimersByTimeAsync(150);
    expect(store.saves).toHaveLength(0);

    store.failSaves = false;
    await registry.get("w1:a.ts")!.flush();
    expect(store.files.get("w1:a.ts")).toBe("1const a = 1;\n");
  });

  it("ignores unknown message types and messages from sockets not in the room", async () => {
    const a = await connect("alice");
    const room = registry.get("w1:a.ts")!;
    expect(() => room.handleMessage(a.conn, new Uint8Array([99]))).not.toThrow();
    const stranger = new FakeClient("mallory");
    room.handleMessage(stranger.conn, new Uint8Array([0, 2, 1, 0]));
    expect(room.text).toBe("const a = 1;\n");
  });
});
