import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, rm, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { isGitSegment, isInsideOrEqual } from "./containment.js";
import { WorkspacePathError, errnoCode } from "./errors.js";
import { ROOT, parseRelativePath, resolveInWorkspace } from "./paths.js";

const { O_RDONLY, O_WRONLY, O_CREAT, O_TRUNC, O_EXCL, O_NOFOLLOW, O_NONBLOCK } = constants;

export const FILE_MODE = 0o640;
export const DIR_MODE = 0o750;
export const DEFAULT_MAX_READ_BYTES = 10 * 1024 * 1024;

export interface DirEntry {
  name: string;
  /** Workspace-relative POSIX path, usable as input to the other operations. */
  path: string;
  type: "file" | "directory" | "other";
  /** The entry is a symlink whose target resolves inside the workspace. */
  symlink: boolean;
}

export interface WorkspaceFsOptions {
  maxReadBytes?: number;
}

/** Converts Node fs errors into WorkspacePathError so callers get one error type. */
function toPathError(err: unknown, relPath: string): WorkspacePathError {
  if (err instanceof WorkspacePathError) return err;
  const where = JSON.stringify(relPath);
  switch (errnoCode(err)) {
    case "ENOENT":
      return new WorkspacePathError("NOT_FOUND", `No such file or directory (or missing parent): ${where}`, { cause: err });
    case "EEXIST":
    case "ENOTEMPTY":
      return new WorkspacePathError("ALREADY_EXISTS", `Already exists: ${where}`, { cause: err });
    case "ENOTDIR":
      return new WorkspacePathError("NOT_A_DIRECTORY", `Not a directory: ${where}`, { cause: err });
    case "EISDIR":
      return new WorkspacePathError("NOT_A_FILE", `Is a directory: ${where}`, { cause: err });
    case "ELOOP":
      // O_NOFOLLOW hit a symlink that was not there when we checked.
      return new WorkspacePathError("SYMLINK_RACE", `Path changed into a symlink: ${where}`, { cause: err });
    default:
      return new WorkspacePathError("IO_ERROR", `File operation failed: ${where}`, { cause: err });
  }
}

async function guarded<T>(relPath: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw toPathError(err, relPath);
  }
}

function assertNotRoot(relPath: string): void {
  if (parseRelativePath(relPath).length === 0) {
    throw new WorkspacePathError("IS_ROOT", "This operation cannot target the workspace root.");
  }
}

/**
 * File operations for the editor, confined to one workspace folder.
 * Every method resolves its path with resolveInWorkspace first, refuses
 * `.git`, and opens files with O_NOFOLLOW so a symlink swapped in after the
 * check makes the call fail instead of following it.
 */
export class WorkspaceFs {
  private readonly maxReadBytes: number;

  /** `rootReal` must be the resolved root from validateWorkspaceRoot (workspace.rootPath). */
  constructor(
    readonly rootReal: string,
    options: WorkspaceFsOptions = {},
  ) {
    this.maxReadBytes = options.maxReadBytes ?? DEFAULT_MAX_READ_BYTES;
  }

  async readFile(relPath: string): Promise<Buffer> {
    return guarded(relPath, async () => {
      const target = await resolveInWorkspace(this.rootReal, relPath, { mode: "mustExist" });
      // O_NONBLOCK: opening a FIFO someone made with the terminal must not hang the server.
      const handle = await open(target, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
      try {
        const info = await handle.stat();
        if (!info.isFile()) throw new WorkspacePathError("NOT_A_FILE", `Not a regular file: ${relPath}`);
        if (info.size > this.maxReadBytes) throw new WorkspacePathError("TOO_LARGE", `File is too large: ${relPath}`);
        return await handle.readFile();
      } finally {
        await handle.close();
      }
    });
  }

  /** Overwrites the file, or creates it if missing. The parent directory must exist. */
  async writeFile(relPath: string, data: string | Uint8Array): Promise<void> {
    assertNotRoot(relPath);
    return guarded(relPath, async () => {
      const target = await resolveInWorkspace(this.rootReal, relPath, { mode: "forCreate" });
      const existing = await lstat(target).catch(() => null);
      if (existing && !existing.isFile()) throw new WorkspacePathError("NOT_A_FILE", `Not a regular file: ${relPath}`);
      const handle = await open(target, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW | O_NONBLOCK, FILE_MODE);
      try {
        await handle.writeFile(data);
      } finally {
        await handle.close();
      }
    });
  }

  /** Creates a new file; fails with ALREADY_EXISTS if anything is already there. */
  async createFile(relPath: string, data: string | Uint8Array = ""): Promise<void> {
    assertNotRoot(relPath);
    return guarded(relPath, async () => {
      const target = await resolveInWorkspace(this.rootReal, relPath, { mode: "forCreate", followFinalSymlink: false });
      // O_CREAT|O_EXCL never follows a symlink in the final component.
      const handle = await open(target, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, FILE_MODE);
      try {
        await handle.writeFile(data);
      } finally {
        await handle.close();
      }
    });
  }

  /** Creates one directory. The parent must exist (not recursive). */
  async mkdir(relPath: string): Promise<void> {
    assertNotRoot(relPath);
    return guarded(relPath, async () => {
      const target = await resolveInWorkspace(this.rootReal, relPath, { mode: "forCreate", followFinalSymlink: false });
      await mkdir(target, { mode: DIR_MODE });
    });
  }

  /**
   * Deletes a file, symlink or directory (recursively). A symlink is removed
   * itself; its target is never touched. fs.rm does not follow symlinks
   * found inside a directory tree either.
   */
  async delete(relPath: string): Promise<void> {
    assertNotRoot(relPath);
    return guarded(relPath, async () => {
      const target = await resolveInWorkspace(this.rootReal, relPath, { mode: "mustExist", followFinalSymlink: false });
      const info = await lstat(target);
      if (info.isDirectory()) await rm(target, { recursive: true });
      else await unlink(target);
    });
  }

  /** Moves an entry. Source and destination are both checked; the destination must not exist. */
  async rename(fromRel: string, toRel: string): Promise<void> {
    assertNotRoot(fromRel);
    assertNotRoot(toRel);
    const from = await guarded(fromRel, () =>
      resolveInWorkspace(this.rootReal, fromRel, { mode: "mustExist", followFinalSymlink: false }),
    );
    return guarded(toRel, async () => {
      const to = await resolveInWorkspace(this.rootReal, toRel, { mode: "forCreate", followFinalSymlink: false });
      if (await lstat(to).catch(() => null)) {
        throw new WorkspacePathError("ALREADY_EXISTS", `Destination already exists: ${toRel}`);
      }
      await rename(from, to);
    });
  }

  /**
   * Lists a directory. `.git` is hidden, and symlinks that resolve outside
   * the workspace, into .git, or nowhere are left out rather than followed.
   */
  async list(relPath: string = ROOT): Promise<DirEntry[]> {
    return guarded(relPath, async () => {
      const dir = await resolveInWorkspace(this.rootReal, relPath, { mode: "mustExist" });
      if (!(await stat(dir)).isDirectory()) throw new WorkspacePathError("NOT_A_DIRECTORY", `Not a directory: ${relPath}`);
      const relDir = path.relative(this.rootReal, dir).split(path.sep).join("/");

      const entries: DirEntry[] = [];
      for (const dirent of await readdir(dir, { withFileTypes: true })) {
        if (isGitSegment(dirent.name)) continue;
        const entryRel = relDir === "" ? dirent.name : `${relDir}/${dirent.name}`;
        const full = path.join(dir, dirent.name);

        if (dirent.isSymbolicLink()) {
          const real = await realpath(full).catch(() => null);
          if (real === null || !isInsideOrEqual(this.rootReal, real)) continue;
          if (path.relative(this.rootReal, real).split(path.sep).some(isGitSegment)) continue;
          const info = await stat(real).catch(() => null);
          if (info === null) continue;
          entries.push({ name: dirent.name, path: entryRel, type: kindOf(info), symlink: true });
          continue;
        }
        entries.push({ name: dirent.name, path: entryRel, type: kindOf(dirent), symlink: false });
      }
      return entries.sort((a, b) => a.name.localeCompare(b.name));
    });
  }
}

function kindOf(info: { isFile(): boolean; isDirectory(): boolean }): DirEntry["type"] {
  if (info.isDirectory()) return "directory";
  if (info.isFile()) return "file";
  return "other";
}
