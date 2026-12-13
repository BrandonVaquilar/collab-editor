import { useCallback, useEffect, useState } from "react";
import type { ApiTreeEntry } from "@collab/shared";
import { api } from "../../api/client";

interface Props {
  workspaceId: string;
  openPath: string | null;
  onOpen: (path: string) => void;
  /** Bumped by the parent after a change, to reload open folders. */
  version: number;
}

/** Lazy file tree: each folder lists its children the first time it opens. */
export function FileTree({ workspaceId, openPath, onOpen, version }: Props) {
  return (
    <nav className="tree" aria-label="Files">
      <Folder workspaceId={workspaceId} path="." depth={0} openPath={openPath} onOpen={onOpen} version={version} />
    </nav>
  );
}

function Folder({ workspaceId, path, depth, openPath, onOpen, version }: Props & { path: string; depth: number }) {
  const [entries, setEntries] = useState<ApiTreeEntry[] | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const load = useCallback(() => {
    api.tree(workspaceId, path).then(
      (list) => setEntries(sortEntries(list)),
      () => setEntries([]),
    );
  }, [workspaceId, path]);
  useEffect(load, [load, version]);

  if (!entries) return null;

  return (
    <ul role={depth === 0 ? "tree" : "group"}>
      {entries.map((entry) => {
        const isDir = entry.type === "directory";
        const isOpen = expanded.has(entry.path);
        return (
          <li key={entry.path} role="treeitem" aria-expanded={isDir ? isOpen : undefined}>
            <button
              className={`tree-row${entry.path === openPath ? " active" : ""}`}
              style={{ paddingLeft: `${0.75 + depth * 0.9}rem` }}
              disabled={entry.type === "other"}
              onClick={() => {
                if (!isDir) return onOpen(entry.path);
                setExpanded((prev) => {
                  const next = new Set(prev);
                  if (next.has(entry.path)) next.delete(entry.path);
                  else next.add(entry.path);
                  return next;
                });
              }}
            >
              <span className="tree-icon" aria-hidden>
                {isDir ? (isOpen ? "▾" : "▸") : "·"}
              </span>
              {entry.name}
              {entry.symlink && <span className="muted"> ↪</span>}
            </button>
            {isDir && isOpen && (
              <Folder
                workspaceId={workspaceId}
                path={entry.path}
                depth={depth + 1}
                openPath={openPath}
                onOpen={onOpen}
                version={version}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Folders first, then files, each alphabetical. */
function sortEntries(list: ApiTreeEntry[]): ApiTreeEntry[] {
  return [...list].sort((a, b) =>
    a.type === b.type ? a.name.localeCompare(b.name) : a.type === "directory" ? -1 : b.type === "directory" ? 1 : 0,
  );
}
