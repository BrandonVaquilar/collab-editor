import { useMemo } from "react";
import type { WebsocketProvider } from "y-websocket";
import { Editor } from "./Editor";
import { getDocIdFromUrl, getLocalUser } from "./identity";
import { useCollabDoc, useConnectionStatus, useOnlineUsers } from "./useCollabDoc";

export function App() {
  const docId = useMemo(getDocIdFromUrl, []);
  const user = useMemo(getLocalUser, []);
  const collab = useCollabDoc(docId);

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1>Collab Editor</h1>
          <p className="doc-id">
            Document <code>{docId}</code> · share this page's URL to edit together
          </p>
        </div>
        {collab && <Presence provider={collab.provider} />}
      </header>
      <main>
        {collab ? (
          <Editor ydoc={collab.ydoc} provider={collab.provider} user={user} />
        ) : (
          <p className="muted">Loading…</p>
        )}
      </main>
    </div>
  );
}

function Presence({ provider }: { provider: WebsocketProvider }) {
  const status = useConnectionStatus(provider);
  const users = useOnlineUsers(provider);
  const label = { connected: "Connected", connecting: "Connecting…", disconnected: "Reconnecting…" }[status];

  return (
    <div className="presence">
      <span className={`status status-${status}`}>{label}</span>
      <ul className="avatars" aria-label="People in this document">
        {users.map((u) => (
          <li key={u.id} title={u.name} style={{ background: u.color }}>
            {u.name.split(" ").map((w) => w[0]).join("")}
          </li>
        ))}
      </ul>
    </div>
  );
}
