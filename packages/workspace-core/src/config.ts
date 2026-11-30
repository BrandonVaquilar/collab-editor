import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { isInside } from "./containment.js";
import { ConfigError } from "./errors.js";

export const WORKSPACE_ROOTS_ENV = "COLLAB_WORKSPACE_ROOTS";

export interface WorkspaceConfig {
  /** Allowed base directories, absolute and fully resolved (no symlinks). */
  readonly bases: readonly string[];
}

/**
 * Reads the allowed base directories from COLLAB_WORKSPACE_ROOTS
 * (separated by path.delimiter, ":" on Linux) and resolves each one.
 * Throws ConfigError so the server refuses to start with a bad setting
 * instead of running with a surprising one.
 */
export async function loadWorkspaceConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<WorkspaceConfig> {
  const raw = env[WORKSPACE_ROOTS_ENV];
  if (raw === undefined || raw.trim() === "") {
    throw new ConfigError(`${WORKSPACE_ROOTS_ENV} is not set; list at least one base directory.`);
  }

  const bases: string[] = [];
  for (const entry of raw.split(path.delimiter).map((s) => s.trim())) {
    if (entry === "") continue;
    if (entry.includes("\0")) throw new ConfigError(`${WORKSPACE_ROOTS_ENV} contains a NUL byte.`);
    if (!path.isAbsolute(entry)) {
      throw new ConfigError(`Workspace base must be an absolute path: ${JSON.stringify(entry)}`);
    }

    let real: string;
    try {
      real = await realpath(entry);
    } catch (err) {
      throw new ConfigError(`Workspace base does not exist: ${entry}`, { cause: err });
    }
    if (!(await stat(real)).isDirectory()) {
      throw new ConfigError(`Workspace base is not a directory: ${entry}`);
    }
    if (real === path.parse(real).root) {
      throw new ConfigError("The filesystem root cannot be a workspace base.");
    }
    if (!bases.includes(real)) bases.push(real);
  }

  if (bases.length === 0) {
    throw new ConfigError(`${WORKSPACE_ROOTS_ENV} is set but lists no directories.`);
  }

  // Nested bases would let a base itself (e.g. /srv/repos) become a workspace
  // of its parent base (/srv), which defeats the "never the base itself" rule.
  for (const a of bases) {
    for (const b of bases) {
      if (isInside(a, b)) throw new ConfigError(`Workspace bases must not be nested: ${b} is inside ${a}`);
    }
  }

  return Object.freeze({ bases: Object.freeze(bases) });
}
