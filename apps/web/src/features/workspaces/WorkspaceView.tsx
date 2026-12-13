import { useEffect, useMemo, useState } from "react";
import { colorFor, type ApiUser, type ApiWorkspace, type PresenceUser } from "@collab/shared";
import { api, ApiRequestError } from "../../api/client";
import { FileTree } from "../files/FileTree";
import { CodeEditor } from "../editor/CodeEditor";
import { useFileRoom, usePeople, useRoomStatus, type RoomClosedReason } from "../editor/useFileRoom";
import { Presence } from "../presence/Presence";

const CLOSED_MESSAGE: Record<RoomClosedReason, string> = {
  "not-found": "This file no longer exists. It may have been renamed or deleted.",
  "not-editable": "This file is binary or too large to edit here.",
  forbidden: "You no longer have access to this workspace.",
  archived: "This workspace was archived by its leader.",
  "signed-out": "Your session ended. Sign in again.",
};

interface Props {
  user: ApiUser;
  workspaceId: string;
  path: string | null;
  onOpenFile: (path: string | null) => void;
  onLeave: () => void;
}

/** File tree on the left, the open file on the right. */
export function WorkspaceView({ user, workspaceId, path, onOpenFile, onLeave }: Props) {
  const [workspace, setWorkspace] = useState<ApiWorkspace | null>(null);
  const [treeVersion, setTreeVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.workspace(workspaceId).then(setWorkspace, () => onLeave());
  }, [workspaceId, onLeave]);

  const run = (action: Promise<unknown>) =>
    action.then(
      () => {
        setError(null);
        setTreeVersion((v) => v + 1);
      },
      (err: unknown) => setError(err instanceof ApiRequestError ? err.message : "Something went wrong."),
    );

  const newFile = () => {
    const name = window.prompt("New file path (e.g. src/util.ts)");
    if (name) void run(api.createFile(workspaceId, name, "file").then(() => onOpenFile(name)));
  };
  const newFolder = () => {
    const name = window.prompt("New folder path");
    if (name) void run(api.createFile(workspaceId, name, "directory"));
  };
  const renameOpen = () => {
    if (!path) return;
    const to = window.prompt("Rename to", path);
    if (to && to !== path) void run(api.rename(workspaceId, path, to).then(() => onOpenFile(to)));
  };
  const deleteOpen = () => {
    if (path && window.confirm(`Delete ${path}? This can't be undone.`)) {
      void run(api.deleteFile(workspaceId, path).then(() => onOpenFile(null)));
    }
  };

  if (!workspace) return <p className="muted">Loading workspace…</p>;

  return (
    <div className="workspace">
      <aside className="sidebar">
        <div className="sidebar-head">
          <button className="link" onClick={onLeave}>
            ← Workspaces
          </button>
          <h2>{workspace.name}</h2>
          <p className="muted small">
            {workspace.folderName}/ · {workspace.members.map((m) => m.name).join(", ")}
          </p>
          <div className="button-row">
            <button className="button small" onClick={newFile}>
              New file
            </button>
            <button className="button small ghost" onClick={newFolder}>
              New folder
            </button>
          </div>
          {error && <p className="error small">{error}</p>}
        </div>
        <FileTree workspaceId={workspaceId} openPath={path} onOpen={onOpenFile} version={treeVersion} />
      </aside>
      <section className="editor-pane">
        {path ? (
          <OpenFile key={path} user={user} workspaceId={workspaceId} path={path} onRename={renameOpen} onDelete={deleteOpen} />
        ) : (
          <div className="empty">
            <p className="kicker">No file open</p>
            <p className="muted">Pick a file on the left. Everyone who opens the same file edits it together.</p>
          </div>
        )}
      </section>
    </div>
  );
}

function OpenFile({
  user,
  workspaceId,
  path,
  onRename,
  onDelete,
}: {
  user: ApiUser;
  workspaceId: string;
  path: string;
  onRename: () => void;
  onDelete: () => void;
}) {
  const presence: PresenceUser = useMemo(() => ({ id: user.id, name: user.name, color: colorFor(user.id) }), [user]);
  const { room, closed } = useFileRoom(workspaceId, path, presence);
  const status = useRoomStatus(room?.provider);
  const people = usePeople(room?.provider);

  return (
    <>
      <header className="file-bar">
        <code className="file-path">{path}</code>
        <div className="file-actions">
          <Presence status={status} people={people} />
          <button className="button small ghost" onClick={onRename}>
            Rename
          </button>
          <button className="button small ghost danger" onClick={onDelete}>
            Delete
          </button>
        </div>
      </header>
      {closed ? (
        <div className="empty">
          <p className="error">{CLOSED_MESSAGE[closed]}</p>
        </div>
      ) : (
        room && <CodeEditor room={room} path={path} />
      )}
    </>
  );
}
