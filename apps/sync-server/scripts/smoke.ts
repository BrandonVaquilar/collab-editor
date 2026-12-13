/**
 * Smoke test against a running sync server.
 *
 * Signs in as the dev users, finds the seeded "Demo" workspace, and opens one
 * file from two y-websocket clients (Alice and Bob). Their concurrent edits
 * must converge, Alice's presence must reach Bob, the edit must be saved to
 * disk, and a non-member (Carol) must be refused. Exits non-zero on failure.
 *
 *   pnpm --filter @collab/sync-server smoke      (server must be running)
 *   SYNC_HOST=127.0.0.1 SYNC_PORT=1234 ...       to point elsewhere
 */
import assert from "node:assert/strict";
import WebSocket from "ws";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { DEFAULT_SYNC_PORT, FILE_TEXT_KEY, formatRoomId, type ApiWorkspace, type PresenceUser } from "@collab/shared";

const HOST = process.env.SYNC_HOST ?? "127.0.0.1";
const PORT = Number(process.env.SYNC_PORT ?? DEFAULT_SYNC_PORT);
const WS_URL = `ws://${HOST}:${PORT}/ws`;
const HTTP_URL = `http://${HOST}:${PORT}`;
const TIMEOUT_MS = 5_000;

function waitFor(label: string, check: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (check()) return resolve();
      if (Date.now() - started > TIMEOUT_MS) return reject(new Error(`timed out waiting for ${label}`));
      setTimeout(tick, 20);
    };
    tick();
  });
}

/**
 * y-websocket types its polyfill option as the DOM WebSocket constructor.
 * `ws` implements the same runtime API that y-websocket uses (onopen, onmessage,
 * onclose, send, close, binaryType = "arraybuffer"), but its TypeScript
 * declarations model events and `binaryType` differently from lib.dom, so the
 * two types are not structurally compatible. This is the one interop seam
 * where we assert compatibility.
 */
const NodeWebSocket = WebSocket as unknown as typeof globalThis.WebSocket;

function connect(roomId: string, as: string): { doc: Y.Doc; provider: WebsocketProvider } {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(WS_URL, encodeURIComponent(roomId), doc, {
    WebSocketPolyfill: NodeWebSocket,
    // Dev sign-in by query parameter (the browser uses a cookie instead).
    params: { as },
    // Both clients live in one process, so BroadcastChannel would let them
    // sync with each other directly and bypass the server. Force the network path.
    disableBc: true,
  });
  return { doc, provider };
}

async function main(): Promise<void> {
  // 1. Health endpoint
  const health = await fetch(`${HTTP_URL}/health`);
  assert.equal(health.status, 200, "/health status");
  const body = (await health.json()) as { ok: boolean; rooms: number; connections: number };
  assert.equal(body.ok, true, "/health ok");
  console.log(`✓ GET /health → ${health.status} ${JSON.stringify(body)}`);

  // 2. Find the seeded workspace as Alice
  const list = await fetch(`${HTTP_URL}/api/workspaces?as=alice`);
  assert.equal(list.status, 200, "/api/workspaces status");
  const demo = ((await list.json()) as ApiWorkspace[]).find((w) => w.name === "Demo");
  assert.ok(demo, "Demo workspace exists");
  const unauth = await fetch(`${HTTP_URL}/api/workspaces`);
  assert.equal(unauth.status, 401, "signed-out request refused");
  console.log(`✓ Demo workspace ${demo.id} visible to Alice; signed-out request → 401`);

  // 3. A fresh file, opened by two members
  const file = `smoke-${Date.now().toString(36)}.txt`;
  const created = await fetch(`${HTTP_URL}/api/workspaces/${demo.id}/files?as=alice`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: file, type: "file" }),
  });
  assert.equal(created.status, 201, "file created");
  const roomId = formatRoomId({ workspaceId: demo.id, path: file });
  const a = connect(roomId, "alice");
  const b = connect(roomId, "bob");
  await waitFor("both clients synced", () => a.provider.synced && b.provider.synced);
  console.log(`✓ Alice and Bob connected and synced to "${roomId}"`);

  // 4. Concurrent edits: both insert at position 0 before seeing each other's change
  const textA = a.doc.getText(FILE_TEXT_KEY);
  const textB = b.doc.getText(FILE_TEXT_KEY);
  textA.insert(0, "hello from A. ");
  textB.insert(0, "hello from B. ");
  for (let i = 0; i < 20; i++) {
    textA.insert(textA.length, `a${i} `);
    textB.insert(0, `b${i} `);
  }

  const expected =
    "hello from A. ".length +
    "hello from B. ".length +
    Array.from({ length: 20 }, (_, i) => `a${i} `.length + `b${i} `.length).reduce((s, n) => s + n, 0);

  await waitFor("documents to converge", () => textA.toString() === textB.toString() && textA.length === expected);
  assert.equal(textA.toString(), textB.toString(), "text content converged");
  assert.deepEqual(Y.encodeStateVector(a.doc), Y.encodeStateVector(b.doc), "state vectors match");
  assert.ok(textA.toString().includes("hello from A.") && textA.toString().includes("hello from B."));
  console.log(`✓ concurrent edits converged (${textA.length} chars, identical on both clients)`);
  console.log(`  "${textA.toString().slice(0, 72)}…"`);

  // 5. Awareness: A's presence shows up on B
  const userA: PresenceUser = { id: "alice", name: "Alice", color: "#0090ff" };
  a.provider.awareness.setLocalStateField("user", userA);
  const aId = a.doc.clientID;
  await waitFor("A's awareness on B", () => {
    const state = b.provider.awareness.getStates().get(aId);
    return (state?.user as PresenceUser | undefined)?.name === userA.name;
  });
  assert.deepEqual(b.provider.awareness.getStates().get(aId)?.user, userA);
  console.log(`✓ awareness from A (clientID ${aId}) visible on B: ${JSON.stringify(userA)}`);

  // 6. Disconnecting A removes its presence on B
  a.provider.destroy();
  await waitFor("A's awareness removed on B", () => !b.provider.awareness.getStates().has(aId));
  console.log("✓ A's presence removed on B after disconnect");

  const final = textB.toString();
  b.provider.destroy();
  a.doc.destroy();
  b.doc.destroy();

  // 7. The last one out saves the file; reopening reads it back from disk
  await new Promise((r) => setTimeout(r, 300));
  const c = connect(roomId, "bob");
  await waitFor("reopened file synced", () => c.provider.synced);
  assert.equal(c.doc.getText(FILE_TEXT_KEY).toString(), final, "saved text reloaded from disk");
  c.provider.destroy();
  c.doc.destroy();
  console.log("✓ edits saved to disk and reloaded after everyone left");

  // 8. A non-member can't open the socket
  const refused = await new Promise<number>((resolve) => {
    const ws = new WebSocket(`${WS_URL}/${encodeURIComponent(roomId)}?as=carol`);
    ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
    ws.on("open", () => resolve(101));
  });
  assert.equal(refused, 404, "non-member handshake refused");
  console.log("✓ non-member (Carol) refused with 404");

  const removed = await fetch(`${HTTP_URL}/api/workspaces/${demo.id}/files?as=alice&path=${encodeURIComponent(file)}`, {
    method: "DELETE",
  });
  assert.equal(removed.status, 204, "smoke file deleted");
  console.log("\nSMOKE TEST PASSED");
}

main().catch((err: unknown) => {
  console.error("\nSMOKE TEST FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
