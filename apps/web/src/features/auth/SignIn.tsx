import { useEffect, useState } from "react";
import type { ApiUser } from "@collab/shared";
import { api } from "../../api/client";

/**
 * DEV ONLY sign-in: pick one of the demo people. Step 4 replaces this with
 * real accounts; the rest of the app only sees the signed-in ApiUser.
 */
export function SignIn({ onSignedIn }: { onSignedIn: (user: ApiUser) => void }) {
  const [users, setUsers] = useState<ApiUser[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.devUsers().then(setUsers, () => setError("Can't reach the sync server. Is it running?"));
  }, []);

  return (
    <section className="panel sign-in">
      <p className="kicker">Development sign-in</p>
      <h1>Who are you?</h1>
      <p className="muted">Open a second window as someone else to see live editing.</p>
      {error && <p className="error">{error}</p>}
      <div className="button-row">
        {users.map((u) => (
          <button key={u.id} className="button" onClick={() => void api.devSignIn(u.id).then(onSignedIn)}>
            {u.name}
          </button>
        ))}
      </div>
    </section>
  );
}
