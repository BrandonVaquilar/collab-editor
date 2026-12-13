import { useCallback, useEffect, useState } from "react";
import type { ApiUser } from "@collab/shared";
import { api } from "../api/client";
import { SignIn } from "../features/auth/SignIn";
import { WorkspaceList } from "../features/workspaces/WorkspaceList";
import { WorkspaceView } from "../features/workspaces/WorkspaceView";
import { type Route, readRoute, writeRoute } from "./route";

export function App() {
  const [user, setUser] = useState<ApiUser | null | undefined>(undefined);
  const [route, setRoute] = useState<Route>(readRoute);

  useEffect(() => {
    api.me().then(setUser, () => setUser(null));
    const onPop = () => setRoute(readRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const go = useCallback((next: Route) => {
    writeRoute(next);
    setRoute(next);
  }, []);
  const leave = useCallback(() => go({ workspaceId: null, path: null }), [go]);

  const signOut = () => void api.signOut().then(() => setUser(null));

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="/" onClick={(e) => (e.preventDefault(), leave())}>
          <span className="brand-mark" aria-hidden />
          Collab Editor
        </a>
        {user && (
          <div className="whoami">
            <span className="muted small">Signed in as</span> <strong>{user.name}</strong>
            <button className="link" onClick={signOut}>
              Sign out
            </button>
          </div>
        )}
      </header>
      <main className={route.workspaceId && user ? "main full" : "main"}>
        {user === undefined ? null : user === null ? (
          <SignIn onSignedIn={setUser} />
        ) : route.workspaceId ? (
          <WorkspaceView
            user={user}
            workspaceId={route.workspaceId}
            path={route.path}
            onOpenFile={(path) => go({ workspaceId: route.workspaceId, path })}
            onLeave={leave}
          />
        ) : (
          <WorkspaceList onOpen={(id) => go({ workspaceId: id, path: null })} />
        )}
      </main>
    </div>
  );
}
