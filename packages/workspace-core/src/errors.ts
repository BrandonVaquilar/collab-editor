/** Thrown at startup when COLLAB_WORKSPACE_ROOTS is unusable. */
export class ConfigError extends Error {
  override name = "ConfigError";
}

export type WorkspaceRootErrorCode =
  | "INVALID_PATH"
  | "RELATIVE_PATH"
  | "NOT_FOUND"
  | "NOT_A_DIRECTORY"
  /** The candidate is an allowed base itself. A workspace must be strictly inside one. */
  | "IS_BASE"
  /** The candidate (after resolving symlinks) is not inside any allowed base. */
  | "NOT_IN_BASE"
  /** The `base` passed to createWorkspaceFolder is not one of the configured bases. */
  | "NOT_A_BASE"
  /** The candidate contains, or is contained by, another active workspace's folder. */
  | "OVERLAPS_WORKSPACE"
  | "INVALID_NAME"
  | "ALREADY_EXISTS";

/** Choosing or creating a workspace folder failed. */
export class WorkspaceRootError extends Error {
  override name = "WorkspaceRootError";
  constructor(
    readonly code: WorkspaceRootErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export type WorkspacePathErrorCode =
  // Lexical checks on the requested relative path, before touching the disk.
  | "INVALID_PATH"
  | "EMPTY_PATH"
  | "ABSOLUTE_PATH"
  | "NUL_BYTE"
  | "BACKSLASH"
  | "EMPTY_SEGMENT"
  | "DOT_SEGMENT"
  | "TRAVERSAL"
  | "GIT_BLOCKED"
  // Checks after resolving symlinks.
  | "OUTSIDE_ROOT"
  | "DANGLING_SYMLINK"
  | "SYMLINK_LOOP"
  /** The workspace root no longer resolves to the path it was registered with. */
  | "ROOT_CHANGED"
  /** A symlink appeared between the check and the open (O_NOFOLLOW refused it). */
  | "SYMLINK_RACE"
  // Operation results.
  | "IS_ROOT"
  | "NOT_FOUND"
  | "ALREADY_EXISTS"
  | "NOT_A_DIRECTORY"
  | "NOT_A_FILE"
  | "TOO_LARGE"
  | "IO_ERROR";

/** A path inside a workspace was refused or a guarded file operation failed. */
export class WorkspacePathError extends Error {
  override name = "WorkspacePathError";
  constructor(
    readonly code: WorkspacePathErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/** Reads `err.code` from a Node system error without casting. */
export function errnoCode(err: unknown): string | undefined {
  return err instanceof Error && "code" in err && typeof err.code === "string" ? err.code : undefined;
}
