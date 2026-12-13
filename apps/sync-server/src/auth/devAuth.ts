import type { IncomingMessage } from "node:http";
import type { ApiUser } from "@collab/shared";
import { type Authenticator, readCookie } from "./authenticator.js";

export const DEV_USER_COOKIE = "collab_dev_user";

/** Fixed demo people for local development. */
export const DEV_USERS: readonly ApiUser[] = [
  { id: "alice", name: "Alice" },
  { id: "bob", name: "Bob" },
  { id: "carol", name: "Carol" },
];

/**
 * DEV ONLY. Signs a request in as one of DEV_USERS, named by the
 * `collab_dev_user` cookie or a `?as=` query parameter. There are no
 * passwords, so loadServerConfig refuses to enable this in production.
 */
export class DevAuthenticator implements Authenticator {
  async fromRequest(req: IncomingMessage): Promise<ApiUser | null> {
    const fromQuery = new URL(req.url ?? "/", "http://localhost").searchParams.get("as");
    const id = fromQuery ?? readCookie(req, DEV_USER_COOKIE);
    return DEV_USERS.find((u) => u.id === id) ?? null;
  }

  async nameOf(userId: string): Promise<string> {
    return DEV_USERS.find((u) => u.id === userId)?.name ?? userId;
  }
}
