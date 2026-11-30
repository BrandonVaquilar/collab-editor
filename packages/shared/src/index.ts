/**
 * Code shared by the web client and the sync server.
 *
 * The wire format is the standard y-websocket protocol, so the message
 * type numbers below must match what y-websocket's client sends.
 */

export const DEFAULT_SYNC_PORT = 1234;

/** First varuint of every WebSocket message. */
export const MessageType = {
  Sync: 0,
  Awareness: 1,
  Auth: 2,
  QueryAwareness: 3,
} as const;

/** Document ids appear in URLs, so keep them to a safe, bounded charset. */
const DOC_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export function isValidDocId(id: string): boolean {
  return DOC_ID_PATTERN.test(id);
}

/** Presence info each client publishes through Yjs awareness. */
export interface PresenceUser {
  name: string;
  color: string;
}

export const USER_COLORS = [
  "#e5484d",
  "#f76b15",
  "#ffc53d",
  "#30a46c",
  "#12a594",
  "#0090ff",
  "#6e56cf",
  "#d6409f",
] as const;
