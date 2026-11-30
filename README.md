# Collab Editor

A real-time collaborative document editor: several people edit the same document at once and see each other's cursors live.

**Status: step 1 of 7.** Two browser tabs can edit one document through a sync server written for this project. Auth, persistence, offline support, comments, version history and horizontal scaling come next (see the roadmap below).

## Architecture

```
 Browser tab A                     Browser tab B
 React + Tiptap editor             React + Tiptap editor
 Y.Doc (CRDT) + Awareness          Y.Doc (CRDT) + Awareness
        │  y-websocket client             │
        └──── WebSocket (binary) ────┬────┘
                                     │
                     apps/sync-server (Node + ws)
                     one Room per document:
                       - authoritative Y.Doc
                       - Awareness (presence, cursors)
                       - fan-out of updates to other sockets
```

- **Conflict resolution:** [Yjs](https://github.com/yjs/yjs), a CRDT. Concurrent edits merge automatically and every client ends up with the same document.
- **Wire protocol:** the standard y-websocket binary protocol. Every message begins with a varuint type (`0` sync, `1` awareness). The sync handshake is *step 1* (send my state vector), then *step 2* (send what you're missing), then incremental updates.
- **The sync server is custom code** ([apps/sync-server/src/room.ts](apps/sync-server/src/room.ts)), not Hocuspocus or y-websocket's bundled server. That's where auth, persistence and Redis fan-out will plug in.

## Layout

```
apps/
  web/           React + Vite + Tiptap client
  sync-server/   Node WebSocket sync server
packages/
  shared/        Protocol constants, doc-id validation, presence types
```

## Running locally

Requires Node 20+ and pnpm.

```bash
pnpm install
pnpm dev
```

Then open http://localhost:5173. The URL gets a `?doc=<id>`; open that same URL in a second tab (or browser) and type in both.

- Sync server: `ws://localhost:1234`, health check at http://localhost:1234/health
- Override the server URL with `VITE_SYNC_URL` (see `apps/web/.env.example`).

## Roadmap

1. ✅ Monorepo, editor, Yjs syncing through the custom server
2. Auth, documents and per-document permissions (Postgres + Drizzle)
3. Persistence: append updates, compact into snapshots
4. Offline editing (y-indexeddb), reconnect UX
5. Comments anchored to text, version history
6. Redis pub/sub for multiple server instances, Docker, deploy (Fly.io)
7. Convergence tests, Playwright multi-client tests, k6 load tests, observability, design doc

## Known limits (step 1)

- Documents live in server memory only and disappear on restart.
- No authentication: anyone with the doc id can edit.
- One server instance only.
