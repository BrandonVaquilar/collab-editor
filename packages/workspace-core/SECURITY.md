# workspace-core security model

## The boundary

**One workspace = one folder = one trust boundary.**

- **Members** are fully trusted *inside* the workspace folder: they can read, edit, create, rename and delete files, open a terminal, and connect their own AI agent. They get nothing outside the folder.
- **The leader** (exactly one; leadership can be transferred to an existing member) can also rename the workspace, add and remove members, transfer leadership, and archive. The leader cannot remove themself without transferring leadership first.
- **Archived** workspaces deny everything except the leader reading files. Archiving never deletes files.
- **Non-members** are denied everything. An unknown workspace id gets the same answer as "not a member", so ids can't be probed.

`authorize()` (`src/membership.ts`) is a pure, default-deny function. `WorkspaceService` calls it before every mutation, and step 3's sync server calls `can()` before joining a room (`workspaceId:path`) and `fsFor()` before any file operation. Removals and archives emit `onMemberRemoved` / `onWorkspaceArchived` events so open sockets can be closed at once.

## Choosing the folder

- The admin sets allowed **base directories** in `COLLAB_WORKSPACE_ROOTS` (`:`-separated). Each must be absolute and existing. It is realpath'd at startup, and bases may not be nested or `/`. A bad value stops the server from starting.
- A workspace folder must resolve (after symlinks) to a directory **strictly inside** a base, never the base itself.
- Containment uses `path.relative`, never `startsWith`, so `/srv/repos/project-evil` is not inside `/srv/repos/project`.
- Active workspaces may not overlap: no folder may contain another active workspace's folder or sit inside one.
- In "new folder" mode the name must be one segment matching `[A-Za-z0-9][A-Za-z0-9._-]{0,99}`, and it is created non-recursively with mode `0o750`.

## Paths inside a workspace

`resolveInWorkspace()` (`src/paths.ts`) accepts only canonical POSIX relative paths, and refuses before touching the disk:

- absolute paths, NUL bytes, backslashes, empty segments (`a//b`), and `.` or `..` segments, even ones that would stay inside (`a/../b`);
- any segment named `.git` in any letter case. Editing `.git/hooks` or `.git/config` is code execution the next time anyone runs Git, so the editor never touches `.git`. A later Git service will own it, and it must opt in with `allowGit`.
- percent-encodings are **not** decoded: `%2e%2e%2f` is a literal file name.

Then it resolves symlinks with `realpath`. For files that don't exist yet, it resolves the nearest existing ancestor. The result must stay inside the root and outside `.git`. A symlink that stays inside is fine. One that points outside, into `.git`, or nowhere (dangling) is refused. The root is re-checked on every call, so a root swapped for a symlink fails with `ROOT_CHANGED`.

`WorkspaceFs` (`src/fileops.ts`) builds every editor operation on this:

- Files are opened with `O_NOFOLLOW` and `O_NONBLOCK`, so a FIFO doesn't hang the server. Reads must be a regular file under a size limit.
- Delete and rename act on the entry itself, so deleting a symlink never touches its target. Rename checks both source and destination.
- Listings hide `.git` and leave out symlinks that escape, dangle or point into `.git`.

## Known limit: check-then-use races (TOCTOU)

Every check above happens a moment *before* the operation that uses the path. A process that can write inside the workspace (and members can, through the terminal) can swap a checked directory for a symlink in that gap, and the operation will follow it. `O_NOFOLLOW` only protects the **last** path segment of an open; it does not protect parent directories, `mkdir`, `rename` or `rm`.

Fully closing this needs `openat2(RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS)` or `*at()` syscalls relative to a held directory handle, and Node's `fs` API exposes neither. So in-process path checks are a correctness layer, not the security boundary.

## Deploy requirement: the OS is the real boundary

The terminal and AI agents run arbitrary code, so no path check can contain them. Production **must** run the service as:

1. **A dedicated, unprivileged Linux user** (e.g. `collab`), no sudo, no login shell for humans, and no access to other users' homes, other sites hosted on the machine, the web server's files, or secrets. Workspace folders are owned by (or group-writable for) that user. Then even a won race or a terminal command can only reach what that user can reach, which is the workspace folders.
2. **Terminals and agents sandboxed per workspace** (step 3 and later): each session is confined to its workspace folder, for example with bubblewrap, systemd-run with `ProtectSystem=strict`, `ReadWritePaths=<root>` and `PrivateTmp`, or a container. Otherwise any member can `cd ..` into every other workspace that the service user can read.

This package does not create users or change system configuration. That is an explicit deploy step.

## Other gaps to address later

- **Shared service user across workspaces.** Until terminals are sandboxed per workspace, a member of workspace A with a terminal can read workspace B. Per-workspace sandboxing is required before terminals ship.
- **Hard links.** A hard link inside the folder to a file outside can't be detected by path resolution. Members can create one only through the terminal, which already has that access, so this is covered by the OS boundary above.
- **Nested `.git` and Git internals.** Recursive delete of a folder removes a nested repo's `.git` (data loss, not code execution). Files such as `.gitattributes` filter drivers or `.git` *files* (`gitdir:` pointers in worktrees and submodules) can still influence Git. The Git service must run Git with safe config (`core.hooksPath=/dev/null`, `protocol.file.allow=user`, no `safe.directory` wildcard).
- **Rename onto an existing path** is refused by a check-then-rename, which can race. Linux `renameat2(RENAME_NOREPLACE)` isn't available from Node.
- **Repository atomicity.** `authorize` then mutate is two steps. The Postgres repository (step 4) must do both in one transaction, for example re-checking leadership under `SELECT … FOR UPDATE`.
- **Names on disk** can contain characters the resolver rejects (such as `\`), so the listing may show entries the editor can't open. That is safe but awkward.
