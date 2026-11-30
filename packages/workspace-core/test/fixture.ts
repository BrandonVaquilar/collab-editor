import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type WorkspaceConfig, loadWorkspaceConfig } from "../src/config.js";

/**
 * A throwaway tree under os.tmpdir():
 *
 *   <tmp>/
 *     base/                            allowed base
 *       project/                       the workspace root
 *         README.md
 *         src/a.ts
 *         .git/HEAD, .git/hooks/pre-commit
 *         link-file-inside  -> src/a.ts
 *         link-dir-inside   -> src
 *         link-to-git       -> .git
 *         link-file-out     -> <tmp>/outside/secret.txt
 *         link-dir-out      -> <tmp>/outside
 *         link-sibling      -> <tmp>/base/project-evil
 *         link-dangling-out -> <tmp>/outside/not-yet
 *       project-evil/stolen.txt        prefix sibling of project
 *     outside/secret.txt               not under any base
 */
export interface Fixture {
  tmp: string;
  base: string;
  root: string;
  evil: string;
  outside: string;
  config: WorkspaceConfig;
  cleanup(): Promise<void>;
}

export async function makeFixture(): Promise<Fixture> {
  // realpath: on some systems os.tmpdir() itself is a symlink.
  const tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "collab-wc-")));
  const base = path.join(tmp, "base");
  const root = path.join(base, "project");
  const evil = path.join(base, "project-evil");
  const outside = path.join(tmp, "outside");

  await mkdir(path.join(root, "src"), { recursive: true });
  await mkdir(path.join(root, ".git", "hooks"), { recursive: true });
  await mkdir(evil, { recursive: true });
  await mkdir(outside, { recursive: true });

  await writeFile(path.join(root, "README.md"), "# project\n");
  await writeFile(path.join(root, "src", "a.ts"), "export const a = 1;\n");
  await writeFile(path.join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  await writeFile(path.join(root, ".git", "hooks", "pre-commit"), "#!/bin/sh\n");
  await writeFile(path.join(evil, "stolen.txt"), "evil sibling\n");
  await writeFile(path.join(outside, "secret.txt"), "TOP SECRET\n");

  await symlink("src/a.ts", path.join(root, "link-file-inside"));
  await symlink("src", path.join(root, "link-dir-inside"));
  await symlink(".git", path.join(root, "link-to-git"));
  await symlink(path.join(outside, "secret.txt"), path.join(root, "link-file-out"));
  await symlink(outside, path.join(root, "link-dir-out"));
  await symlink(evil, path.join(root, "link-sibling"));
  await symlink(path.join(outside, "not-yet"), path.join(root, "link-dangling-out"));

  const config = await loadWorkspaceConfig({ COLLAB_WORKSPACE_ROOTS: base });
  return { tmp, base, root, evil, outside, config, cleanup: () => rm(tmp, { recursive: true, force: true }) };
}
