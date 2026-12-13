/** JSON shapes of the HTTP API, shared so client and server can't drift apart. */

export interface ApiUser {
  id: string;
  name: string;
}

export interface ApiMember {
  userId: string;
  name: string;
  isLeader: boolean;
}

export interface ApiWorkspace {
  id: string;
  name: string;
  /** Folder name only. The absolute server path is never sent to clients. */
  folderName: string;
  leaderId: string;
  archived: boolean;
  members: ApiMember[];
}

export interface ApiTreeEntry {
  name: string;
  path: string;
  type: "file" | "directory" | "other";
  symlink: boolean;
}

export interface ApiError {
  error: string;
  /** Stable machine-readable code, e.g. "NOT_FOUND", "LEADER_ONLY". */
  code: string;
}
