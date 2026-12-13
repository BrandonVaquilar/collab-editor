import { useEffect, useState } from "react";
import type { ApiWorkspace } from "@collab/shared";
import { api } from "../../api/client";

export function WorkspaceList({ onOpen }: { onOpen: (id: string) => void }) {
  const [workspaces, setWorkspaces] = useState<ApiWorkspace[] | null>(null);

  useEffect(() => {
    void api.workspaces().then(setWorkspaces);
  }, []);

  if (!workspaces) return <p className="muted">Loading workspaces…</p>;

  return (
    <section className="panel">
      <p className="kicker">Your workspaces</p>
      {workspaces.length === 0 ? (
        <p className="muted">You're not in any workspace yet. Ask a leader to add you.</p>
      ) : (
        <ul className="workspace-list">
          {workspaces.map((w) => (
            <li key={w.id}>
              <button className="workspace-card" onClick={() => onOpen(w.id)} disabled={w.archived}>
                <strong>{w.name}</strong>
                <span className="muted">
                  {w.folderName}/ · {w.members.length} {w.members.length === 1 ? "member" : "members"}
                  {w.archived && " · archived"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
