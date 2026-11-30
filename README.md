# Collab Editor

**Live Share for teams, in the browser.** A collaborative code editor over real folders on a server: a team opens the same workspace, edits the same files at once, and sees each other's cursors live.

> **Status: in active development.** Real-time sync and the workspace security engine are done. The code editor UI over real folders is next. See the [roadmap](#roadmap).

## How it works

- **Workspaces.** A leader creates a workspace by choosing a name, a folder and members. **One workspace = one folder = one trust boundary.** Members have full access *inside* the folder and none outside it. Only the leader can rename the workspace, manage members, transfer leadership or archive it. Archiving stops sharing and never deletes files.
- **Real-time editing.** Each open file is a [Yjs](https://github.com/yjs/yjs) CRDT document. Concurrent edits merge automatically, so every client ends up with identical content without locking.
- **A custom sync server.** The server speaks the standard y-websocket binary protocol but is written for this project, not Hocuspocus or y-websocket's bundled server. Authorization, persistence and multi-instance fan-out plug in there.

```
 Browser A                          Browser B
 editor + Y.Doc + Awareness         editor + Y.Doc + Awareness
        │   y-websocket client              │
        └────── WebSocket (binary) ─────┬───┘
                                        │
                        apps/sync-server (Node + ws)
                        one Room per document:
                          - authoritative Y.Doc
                          - Awareness (presence, cursors)
                          - fan-out to other sockets
                                        │
                        packages/workspace-core
                          - who may join / read / write
                          - every file path confined to the workspace folder
```

### Wire protocol

Every message starts with a varuint type: `0` sync, `1` awareness. On connect, the server and client exchange state vectors (*sync step 1*), send each other whatever the other side is missing (*step 2*), then stream incremental updates. Awareness messages carry presence: the user's name, color and cursor.

### Security model

Filesystem access goes through [`@collab/workspace-core`](packages/workspace-core):

- Workspace folders must sit strictly inside admin-configured base directories (`COLLAB_WORKSPACE_ROOTS`).
- Every file path is validated: no `..`, absolute paths, NUL bytes or backslashes.
- Symlinks are resolved, and anything that escapes the folder is refused.
- `.git` is off-limits to the editor.
- Authorization is a pure, default-deny function.

It is backed by 167 tests, including attack fixtures that use real symlinks. The threat model and its known limits are in [SECURITY.md](packages/workspace-core/SECURITY.md).

## Repository layout

```
apps/
  web/              React + Vite client
  sync-server/      Node WebSocket sync server (+ scripts/smoke.ts)
packages/
  shared/           Protocol constants, id validation, presence types
  workspace-core/   Workspace boundary, guarded file operations, membership & authorization
```

## Running locally

Requires Node 24 (`nvm use` reads `.nvmrc`) and pnpm (`corepack enable`).

```bash
pnpm install
pnpm dev          # web on http://127.0.0.1:5173, sync server on ws://127.0.0.1:1234
```

Open http://localhost:5173. The URL gets a `?doc=<id>`; open the same URL in a second tab or browser and type in both.

Both dev servers bind to `127.0.0.1` only. To use them from another machine, tunnel over SSH rather than exposing the ports:

```bash
ssh -L 5173:localhost:5173 -L 1234:localhost:1234 <your-server>
```

| Command | What it does |
| --- | --- |
| `pnpm dev` | Web client and sync server with hot reload |
| `pnpm typecheck` | TypeScript across all packages |
| `pnpm test` | Unit and attack tests (Vitest) |
| `pnpm smoke` | Two headless clients against a running sync server: concurrent edits converge, presence propagates |
| `pnpm build` | Production build of the web client |

## Secrets and configuration

Configuration comes from environment variables. Copy `*.env.example` to `.env` and fill it in locally. `.env` files, keys and credential files are git-ignored, and three layers keep them out of the repo:

1. **A pre-commit hook** ([scripts/check-secrets.sh](scripts/check-secrets.sh)) rejects env and key files, and anything that looks like an API key, private key or database URL with a password. `pnpm install` enables it.
2. **CI** runs that check plus [gitleaks](https://github.com/gitleaks/gitleaks) over the full history on every push.
3. **GitHub secret scanning with push protection** rejects pushes that contain known token formats.

Run `pnpm secrets:check` to scan every tracked file by hand.

## Roadmap

1. ✅ Monorepo, editor, Yjs sync through the custom server
2. ✅ Workspace boundary and membership engine (`workspace-core`)
3. CodeMirror 6 editor over real folders: one Y.Doc per file, file tree, rooms gated by workspace membership
4. Accounts and auth, Postgres persistence and snapshots
5. Offline editing and reconnect UX
6. Comments and version history
7. Terminals and AI agents in per-workspace OS sandboxes, Redis fan-out, deployment
8. Multi-client end-to-end tests, load tests, observability

## Known limits (current)

- Documents live in server memory and are lost on restart.
- No authentication yet; the editor UI still uses the step 1 single-document demo.
- One sync-server instance only.
