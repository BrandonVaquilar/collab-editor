import path from "node:path";

/**
 * True when `child` is strictly below `parent`. Both must be absolute,
 * already-resolved paths.
 *
 * Uses path.relative instead of `child.startsWith(parent)`, which would
 * wrongly accept /srv/repos/project-evil as inside /srv/repos/project.
 * A relative result of ".." or "../x" (or an absolute one, across roots)
 * means outside. Names that merely begin with two dots, like "..cache",
 * are legitimate children and stay inside.
 */
export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

export function isInsideOrEqual(parent: string, child: string): boolean {
  return path.relative(parent, child) === "" || isInside(parent, child);
}

/** `.git` in any letter case, so case-insensitive filesystems can't sneak `.GIT` past us. */
export function isGitSegment(segment: string): boolean {
  return segment.toLowerCase() === ".git";
}
