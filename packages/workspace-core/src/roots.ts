import { mkdir, realpath, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import type { WorkspaceConfig } from "./config.js";
import { isInside, isInsideOrEqual } from "./containment.js";
import { WorkspaceRootError, errnoCode } from "./errors.js";

/** Mode for folders created through "new folder": owner rwx, group rx, others nothing. */
export const WORKSPACE_DIR_MODE = 0o750;

/**
 * Letters, digits, dot, dash and underscore, starting with a letter or digit.
 * That rules out "", ".", "..", hidden names, leading dashes (option
 * injection in later shell tooling) and any separator.
 */
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/**
 * Resolves `candidate` and checks it is a directory strictly inside one of
 * the allowed bases. Returns the resolved path, which is what gets stored as
 * the workspace's rootPath.
 */
export async function validateWorkspaceRoot(candidate: string, config: WorkspaceConfig): Promise<string> {
  if (typeof candidate !== "string" || candidate === "" || candidate.includes("\0")) {
    throw new WorkspaceRootError("INVALID_PATH", "Workspace folder path is empty or malformed.");
  }
  if (!path.isAbsolute(candidate)) {
    throw new WorkspaceRootError("RELATIVE_PATH", "Workspace folder must be an absolute path.");
  }

  let real: string;
  try {
    real = await realpath(candidate);
  } catch (err) {
    const code = errnoCode(err);
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new WorkspaceRootError("NOT_FOUND", `Folder does not exist: ${candidate}`, { cause: err });
    }
    throw err;
  }
  if (!(await stat(real)).isDirectory()) {
    throw new WorkspaceRootError("NOT_A_DIRECTORY", `Not a directory: ${candidate}`);
  }
  if (config.bases.includes(real)) {
    throw new WorkspaceRootError("IS_BASE", "A workspace must be a folder inside an allowed base, not the base itself.");
  }
  if (!config.bases.some((base) => isInside(base, real))) {
    throw new WorkspaceRootError("NOT_IN_BASE", `Folder is outside every allowed base: ${candidate}`);
  }
  return real;
}

/**
 * One folder, one trust boundary: refuse a root that contains or sits inside
 * another active workspace's root, or members of one would reach into the other.
 */
export function assertNoOverlap(rootReal: string, existingRoots: Iterable<string>): void {
  for (const other of existingRoots) {
    if (isInsideOrEqual(other, rootReal) || isInside(rootReal, other)) {
      throw new WorkspaceRootError("OVERLAPS_WORKSPACE", "That folder overlaps another workspace's folder.");
    }
  }
}

export function validateFolderName(name: string): void {
  if (typeof name !== "string" || !FOLDER_NAME.test(name)) {
    throw new WorkspaceRootError(
      "INVALID_NAME",
      "Folder name must be 1-100 letters, digits, '.', '-' or '_', starting with a letter or digit.",
    );
  }
}

/**
 * "Create new folder" mode: makes `<base>/<name>` (one level, never
 * recursive) with mode 0o750 and returns its resolved path.
 */
export async function createWorkspaceFolder(base: string, name: string, config: WorkspaceConfig): Promise<string> {
  validateFolderName(name);

  let baseReal: string;
  try {
    baseReal = await realpath(base);
  } catch (err) {
    throw new WorkspaceRootError("NOT_A_BASE", `Not an allowed base: ${base}`, { cause: err });
  }
  if (!config.bases.includes(baseReal)) {
    throw new WorkspaceRootError("NOT_A_BASE", `Not an allowed base: ${base}`);
  }

  const target = path.join(baseReal, name);
  try {
    await mkdir(target, { mode: WORKSPACE_DIR_MODE });
  } catch (err) {
    if (errnoCode(err) === "EEXIST") {
      throw new WorkspaceRootError("ALREADY_EXISTS", `Folder already exists: ${name}`, { cause: err });
    }
    throw err;
  }

  // The name has no separators, so the new folder is a direct child of the
  // base. Re-validate anyway in case something swapped it for a symlink.
  try {
    return await validateWorkspaceRoot(target, config);
  } catch (err) {
    await rmdir(target).catch(() => undefined);
    throw err;
  }
}
