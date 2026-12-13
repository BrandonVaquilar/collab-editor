# Recommendations log

Every improvement idea raised while building v1 is recorded here instead of being built straight away. When v1 is finished, this list is audited and only the five with the most value are built.

**Kind:** 🔧 should be changed or fixed before v1 is complete · 💡 idea for after v1.
**Status:** open · done · dropped (with the reason).

| # | Kind | Recommendation | Why | Raised | Status |
| --- | --- | --- | --- | --- | --- |
| R1 | 🔧 | Run the service as a dedicated low-privilege Linux user | Path checks can't close the check-then-use race; the OS user is the real boundary | Step 2 | open (needs the owner's sudo) |
| R2 | 💡 | Sandbox terminals and agents per workspace (bubblewrap / systemd `ReadWritePaths`) | Required before terminals ship; otherwise a member can read other workspaces | Step 2 | open |
| R3 | 💡 | Git service with safe config (`core.hooksPath=/dev/null`, no `safe.directory` wildcard) | `.git` is blocked in the editor; Git needs its own guarded path | Step 2 | open |
| R4 | 🔧 | Atomic authorize-then-mutate in the persistent repository (one transaction) | Two concurrent leader actions could race | Step 2 | open |
| R5 | 💡 | Lint rule (`import/no-restricted-paths` or dependency-cruiser) enforcing package dependency direction | Keeps the layering honest as the code grows | Step 2 | open |
| R6 | 🔧 | Cap WebSocket message size (`maxPayload`) and rate-limit per connection | A single client can currently send unbounded messages | Step 2 | size cap done (step 3); rate limit open |
| R7 | 💡 | Structured logging (pino) with room and user ids | `console.log` is hard to search in production | Step 2 | open |
| R8 | 🔧 | Add a license (MIT) | A public repo without one is "all rights reserved" | Repo setup | open |
| R9 | 💡 | CI status badge in the README | Shows health at a glance | Repo setup | open |
| R10 | 🔧 | Pin `@types/node` to the Node major in use (24) and review the Dependabot major bumps (#2–#6) deliberately | `@types/node` 26 describes APIs Node 24 lacks; TS 7 has no JS API that some tools need | Dependabot | open |
| R11 | 💡 | Leave-workspace action for members | Today only the leader can remove someone | Step 2 | open |
| R12 | 💡 | Postgres instead of SQLite, behind the same repository interface | Needed only for multiple server instances | Planning | open |
| R13 | 🔧 | Persist room snapshots (Y.Doc state) so CRDT ids survive a server restart | The in-memory snapshot store prevents doubled text on reconnect, but not across restarts | Step 3 | open (step 4) |
| R14 | 💡 | One room per real file: key rooms by the resolved path, not the requested one | Two symlinked paths to one file open two rooms whose saves overwrite each other | Step 3 | open |
| R15 | 💡 | Watch the workspace folder (chokidar/fs.watch) and push outside changes into open rooms and the tree | Edits made by tools on the server only show after everyone closes the file | Step 3 | open |
| R16 | 🔧 | Replace `window.prompt`/`confirm` with inline inputs and a confirm dialog | Native prompts look out of place and can't be styled or tested well | Step 3 | open (step 5) |
| R17 | 💡 | Run the sync and API tests against the built server in CI as a required check (`Browser tests`) | It's in CI but not yet required on `main` | Step 3 | open |
