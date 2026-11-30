import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { isGitSegment, isInsideOrEqual } from "./containment.js";
import { WorkspacePathError, errnoCode } from "./errors.js";

/** The relative path that names the workspace root itself. */
export const ROOT = ".";

export type ResolveMode =
  /** The entry must already exist. */
  | "mustExist"
  /** The entry may or may not exist; whatever does exist on the way must stay inside. */
  | "forCreate";

export interface ResolveOptions {
  mode: ResolveMode;
  /**
   * Resolve a symlink in the final segment (default true). Set false for
   * operations on the entry itself (delete, rename), so removing a symlink
   * removes the link rather than its target. Parent segments are always resolved.
   */
  followFinalSymlink?: boolean;
  /** Allow `.git` segments. Only a future Git service should ever set this. */
  allowGit?: boolean;
}

function reject(code: WorkspacePathError["code"], message: string, cause?: unknown): never {
  throw new WorkspacePathError(code, message, cause === undefined ? undefined : { cause });
}

/**
 * Lexical validation, before the disk is touched. Accepts only canonical
 * POSIX relative paths: "a/b/c", optionally with one trailing "/", or "."
 * for the root. Percent-encodings are not decoded: "%2e%2e%2f" is a literal
 * file name, because nothing in this layer should interpret URLs.
 */
export function parseRelativePath(relPath: string): string[] {
  if (typeof relPath !== "string") reject("INVALID_PATH", "Path must be a string.");
  if (relPath === "") reject("EMPTY_PATH", "Path is empty.");
  if (relPath.includes("\0")) reject("NUL_BYTE", "Path contains a NUL byte.");
  if (relPath.includes("\\")) reject("BACKSLASH", "Path contains a backslash; use '/'.");
  if (path.posix.isAbsolute(relPath)) reject("ABSOLUTE_PATH", "Path must be relative to the workspace.");
  if (relPath === ROOT) return [];

  const trimmed = relPath.endsWith("/") ? relPath.slice(0, -1) : relPath;
  const segments = trimmed.split("/");
  for (const segment of segments) {
    if (segment === "") reject("EMPTY_SEGMENT", "Path contains an empty segment ('//').");
    if (segment === "..") reject("TRAVERSAL", "Path contains '..'.");
    if (segment === ".") reject("DOT_SEGMENT", "Path contains '.' segments.");
  }
  return segments;
}

/** Throws unless `real` (resolved) is the root or below it, and outside `.git` unless allowed. */
function assertContained(rootReal: string, real: string, allowGit: boolean): void {
  if (!isInsideOrEqual(rootReal, real)) reject("OUTSIDE_ROOT", "Path resolves outside the workspace.");
  if (!allowGit && path.relative(rootReal, real).split(path.sep).some(isGitSegment)) {
    // Catches a symlink inside the workspace that points into .git.
    reject("GIT_BLOCKED", "Path resolves into .git.");
  }
}

async function isSymlink(p: string): Promise<boolean> {
  try {
    return (await lstat(p)).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The root must still resolve to itself; if it was replaced by a symlink, stop. */
async function assertRootUnchanged(rootReal: string): Promise<void> {
  let current: string;
  try {
    current = await realpath(rootReal);
  } catch (err) {
    reject("ROOT_CHANGED", "Workspace folder is missing.", err);
  }
  if (current !== rootReal) reject("ROOT_CHANGED", "Workspace folder no longer resolves to its registered path.");
}

function mapRealpathError(err: unknown): never {
  switch (errnoCode(err)) {
    case "ENOENT":
      reject("NOT_FOUND", "No such file or directory.", err);
    case "ENOTDIR":
      reject("NOT_A_DIRECTORY", "A parent in the path is not a directory.", err);
    case "ELOOP":
      reject("SYMLINK_LOOP", "Too many levels of symbolic links.", err);
    default:
      reject("IO_ERROR", "Could not resolve path.", err);
  }
}

/**
 * Turns a workspace-relative path into an absolute path that is guaranteed,
 * at the time of the check, to be inside `rootReal` after resolving symlinks.
 *
 * `rootReal` must be the resolved root returned by validateWorkspaceRoot.
 *
 * - mustExist: the target is resolved with realpath.
 * - forCreate: the nearest existing ancestor is resolved and the missing
 *   segments are appended. A dangling symlink on the way is refused, since
 *   creating through it would write wherever it points.
 *
 * There is a window between this check and the caller's use of the path
 * (TOCTOU). See SECURITY.md.
 */
export async function resolveInWorkspace(
  rootReal: string,
  relPath: string,
  options: ResolveOptions,
): Promise<string> {
  const segments = parseRelativePath(relPath);
  const allowGit = options.allowGit ?? false;
  if (!allowGit && segments.some(isGitSegment)) reject("GIT_BLOCKED", "Editor file operations cannot touch .git.");
  await assertRootUnchanged(rootReal);
  if (segments.length === 0) return rootReal;

  if (options.followFinalSymlink === false) {
    // Resolve the parent fully; keep the final segment as a literal name.
    const parent = await resolveInWorkspace(rootReal, segments.slice(0, -1).join("/") || ROOT, {
      mode: options.mode,
      allowGit,
    });
    const entry = path.join(parent, segments[segments.length - 1]!);
    if (options.mode === "mustExist") {
      try {
        await lstat(entry);
      } catch (err) {
        mapRealpathError(err);
      }
    }
    return entry;
  }

  if (options.mode === "mustExist") {
    let real: string;
    try {
      real = await realpath(path.join(rootReal, ...segments));
    } catch (err) {
      mapRealpathError(err);
    }
    assertContained(rootReal, real, allowGit);
    return real;
  }

  // forCreate: walk up to the nearest ancestor that exists.
  for (let depth = segments.length; depth >= 0; depth--) {
    const candidate = path.join(rootReal, ...segments.slice(0, depth));
    let real: string;
    try {
      real = await realpath(candidate);
    } catch (err) {
      if (errnoCode(err) === "ENOENT") {
        if (await isSymlink(candidate)) {
          reject("DANGLING_SYMLINK", "Path goes through a symlink whose target does not exist.", err);
        }
        continue;
      }
      mapRealpathError(err);
    }
    assertContained(rootReal, real, allowGit);
    return path.join(real, ...segments.slice(depth));
  }
  // depth 0 is the root, which assertRootUnchanged proved exists.
  reject("ROOT_CHANGED", "Workspace folder is missing.");
}
