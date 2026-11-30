/**
 * Smoke test against a running sync server.
 *
 * Two y-websocket clients join the same document, edit it concurrently, and
 * must converge to identical content. Client A's awareness state must reach
 * client B. Exits non-zero on any failure.
 *
 *   pnpm --filter @collab/sync-server smoke      (server must be running)
 *   SYNC_HOST=127.0.0.1 SYNC_PORT=1234 ...       to point elsewhere
 */
import assert from "node:assert/strict";
import WebSocket from "ws";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { DEFAULT_SYNC_PORT, type PresenceUser } from "@collab/shared";

const HOST = process.env.SYNC_HOST ?? "127.0.0.1";
const PORT = Number(process.env.SYNC_PORT ?? DEFAULT_SYNC_PORT);
const WS_URL = `ws://${HOST}:${PORT}`;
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

function connect(docId: string): { doc: Y.Doc; provider: WebsocketProvider } {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(WS_URL, docId, doc, {
    WebSocketPolyfill: NodeWebSocket,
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

  // 2. Two clients on the same fresh doc
  const docId = `smoke-${Date.now().toString(36)}`;
  const a = connect(docId);
  const b = connect(docId);
  await waitFor("both clients synced", () => a.provider.synced && b.provider.synced);
  console.log(`✓ both clients connected and synced to doc "${docId}"`);

  // 3. Concurrent edits: both insert at position 0 before seeing each other's change
  const textA = a.doc.getText("content");
  const textB = b.doc.getText("content");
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

  // 4. Awareness: A's presence shows up on B
  const userA: PresenceUser = { name: "Smoke A", color: "#0090ff" };
  a.provider.awareness.setLocalStateField("user", userA);
  const aId = a.doc.clientID;
  await waitFor("A's awareness on B", () => {
    const state = b.provider.awareness.getStates().get(aId);
    return (state?.user as PresenceUser | undefined)?.name === userA.name;
  });
  assert.deepEqual(b.provider.awareness.getStates().get(aId)?.user, userA);
  console.log(`✓ awareness from A (clientID ${aId}) visible on B: ${JSON.stringify(userA)}`);

  // 5. Disconnecting A removes its presence on B
  a.provider.destroy();
  await waitFor("A's awareness removed on B", () => !b.provider.awareness.getStates().has(aId));
  console.log("✓ A's presence removed on B after disconnect");

  b.provider.destroy();
  a.doc.destroy();
  b.doc.destroy();
  console.log("\nSMOKE TEST PASSED");
}

main().catch((err: unknown) => {
  console.error("\nSMOKE TEST FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
