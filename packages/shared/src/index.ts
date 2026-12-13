/**
 * Code shared by the web client and the server.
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

/** WebSocket close codes the server uses (4000-4999 are application-defined). */
export const CloseCode = {
  /** Not signed in, or the session expired. */
  Unauthenticated: 4401,
  /** Signed in, but not allowed in this workspace (or removed from it). */
  Forbidden: 4403,
  /** The file does not exist, or the path is not allowed. */
  NotFound: 4404,
  /** The file is binary or too large to edit as text. */
  NotEditable: 4415,
  /** The workspace was archived while the socket was open. */
  Archived: 4410,
} as const;

/** The Y.Text inside each file's Y.Doc that holds the file contents. */
export const FILE_TEXT_KEY = "content";

/** Ids (workspace ids, legacy doc ids) appear in URLs, so keep them to a safe, bounded charset. */
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export function isValidDocId(id: string): boolean {
  return ID_PATTERN.test(id);
}

/**
 * One collaborative room per file: `<workspaceId>:<relative/path>`.
 * The path part is only checked for shape here; the server re-validates it
 * against the workspace folder with workspace-core before touching disk.
 */
export interface RoomId {
  workspaceId: string;
  path: string;
}

const MAX_PATH_LENGTH = 1024;

export function formatRoomId({ workspaceId, path }: RoomId): string {
  return `${workspaceId}:${path}`;
}

/** Returns null for anything that isn't `<id>:<non-empty relative path>`. */
export function parseRoomId(raw: string): RoomId | null {
  const colon = raw.indexOf(":");
  if (colon <= 0) return null;
  const workspaceId = raw.slice(0, colon);
  const path = raw.slice(colon + 1);
  if (!ID_PATTERN.test(workspaceId)) return null;
  if (path === "" || path.length > MAX_PATH_LENGTH || path.startsWith("/") || path.includes("\0")) return null;
  return { workspaceId, path };
}

/** Presence info each client publishes through Yjs awareness. */
export interface PresenceUser {
  id: string;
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

/** Stable color for a user id, so a person keeps their color across files and tabs. */
export function colorFor(userId: string): string {
  let hash = 0;
  for (const ch of userId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return USER_COLORS[hash % USER_COLORS.length]!;
}

export * from "./api.js";
