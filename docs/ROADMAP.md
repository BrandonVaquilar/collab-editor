# Roadmap

## v1 finish line

v1 is done when every row below is ✅. Each row has a check that proves it, so "done" isn't a matter of opinion.

| # | Step | Done when | Status |
| --- | --- | --- | --- |
| 1 | Real-time sync baseline | Two headless clients converge on concurrent edits (`pnpm smoke`) | ✅ |
| 2 | Workspace boundary + membership engine | 167 attack and policy tests pass (`packages/workspace-core`) | ✅ |
| 3 | Code editor over real folders | CodeMirror 6 with a file tree; one Y.Doc per file (room `workspaceId:path`); files load from and save to disk through `WorkspaceFs`; joins gated by `authorize`; Playwright two-browser test passes | ✅ |
| 4 | Accounts and persistence | Sign-up/sign-in with hashed passwords and HTTP-only sessions; workspaces, members and document updates survive a server restart (SQLite) | ⬜ |
| 5 | Workspace UI | Dashboard to create a workspace (existing or new folder), invite/remove members, transfer leadership, archive; live presence and named cursors | ⬜ |
| 6 | Offline and history | Edits made offline sync on reconnect (IndexedDB); per-file version history with restore | ⬜ |
| 7 | Tests at scale | Playwright test with two browsers typing in one file; load test with 100 simulated clients reporting latency percentiles; all in CI | ⬜ |
| 8 | Ship | Live at collab.brandonvaquilar.com behind the existing tunnel; README with multi-screen demo GIFs; UI matches the portfolio | ⬜ |

### Rules

- Only work that moves a row to ✅ counts, plus bugs and security fixes.
- New ideas go to [RECOMMENDATIONS.md](RECOMMENDATIONS.md), not into the current step.
- After step 8, the recommendations are audited and only the top 5 by value are built.

## Out of scope for v1

- **Terminals and AI agents.** They run arbitrary code, so they need a per-workspace OS sandbox and a dedicated service user first (see [SECURITY.md](../packages/workspace-core/SECURITY.md)).
- **Git integration** (clone, commit, push). It needs its own service with safe Git configuration.
- **Multiple server instances.** Redis fan-out is designed for but not needed at portfolio scale.
