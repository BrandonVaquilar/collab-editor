import type { IncomingMessage } from "node:http";
import type { ApiUser } from "@collab/shared";

/**
 * Turns a request into the signed-in user, or null.
 * Step 3 ships a dev implementation; step 4 replaces it with real sessions.
 */
export interface Authenticator {
  fromRequest(req: IncomingMessage): Promise<ApiUser | null>;
  /** Display name for a user id (for member lists). */
  nameOf(userId: string): Promise<string>;
}

/** Reads one cookie value from a request. */
export function readCookie(req: IncomingMessage, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return undefined;
}
