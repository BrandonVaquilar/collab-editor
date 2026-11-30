import { mkdir, readdir, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadWorkspaceConfig } from "../src/config.js";
import { isInside } from "../src/containment.js";
import { ConfigError, WorkspaceRootError } from "../src/errors.js";
import { assertNoOverlap, createWorkspaceFolder, validateWorkspaceRoot } from "../src/roots.js";
import { type Fixture, makeFixture } from "./fixture.js";

let fx: Fixture;
beforeAll(async () => {
  fx = await makeFixture();
});
afterAll(() => fx.cleanup());

const rootError = (code: WorkspaceRootError["code"]) => expect.objectContaining({ name: "WorkspaceRootError", code });

describe("isInside", () => {
  it("is not fooled by a shared string prefix (project vs project-evil)", () => {
    expect("/srv/repos/project-evil".startsWith("/srv/repos/project")).toBe(true); // the bug we avoid
    expect(isInside("/srv/repos/project", "/srv/repos/project-evil")).toBe(false);
    expect(isInside("/srv/repos/project", "/srv/repos/project-evil/x")).toBe(false);
    expect(isInside("/srv/repos/project", "/srv/repos/project/x")).toBe(true);
  });

  it("treats the parent itself and its ancestors as not inside", () => {
    expect(isInside("/srv/repos", "/srv/repos")).toBe(false);
    expect(isInside("/srv/repos", "/srv")).toBe(false);
  });

  it("keeps names that only start with two dots inside", () => {
    expect(isInside("/srv/repos", "/srv/repos/..cache")).toBe(true);
  });
});

describe("loadWorkspaceConfig", () => {
  it("resolves bases and splits on the path delimiter", async () => {
    const other = path.join(fx.tmp, "other-base");
    await mkdir(other);
    const config = await loadWorkspaceConfig({ COLLAB_WORKSPACE_ROOTS: `${fx.base}${path.delimiter}${other}` });
    expect(config.bases).toEqual([fx.base, other]);
  });

  it("realpaths a base given through a symlink", async () => {
    const alias = path.join(fx.tmp, "base-alias");
    await symlink(fx.base, alias);
    expect((await loadWorkspaceConfig({ COLLAB_WORKSPACE_ROOTS: alias })).bases).toEqual([fx.base]);
  });

  it.each([
    ["unset", {}],
    ["empty", { COLLAB_WORKSPACE_ROOTS: "  " }],
    ["relative", { COLLAB_WORKSPACE_ROOTS: "repos" }],
    ["missing", { COLLAB_WORKSPACE_ROOTS: "/definitely/not/here/collab" }],
    ["filesystem root", { COLLAB_WORKSPACE_ROOTS: "/" }],
  ])("rejects a %s base", async (_label, env) => {
    await expect(loadWorkspaceConfig(env)).rejects.toBeInstanceOf(ConfigError);
  });

  it("rejects a base that is a file", async () => {
    await expect(loadWorkspaceConfig({ COLLAB_WORKSPACE_ROOTS: path.join(fx.outside, "secret.txt") })).rejects.toBeInstanceOf(
      ConfigError,
    );
  });

  it("rejects nested bases", async () => {
    const env = { COLLAB_WORKSPACE_ROOTS: `${fx.tmp}${path.delimiter}${fx.base}` };
    await expect(loadWorkspaceConfig(env)).rejects.toThrow(/nested/);
  });
});

describe("validateWorkspaceRoot", () => {
  it("accepts a folder strictly inside a base and returns its real path", async () => {
    expect(await validateWorkspaceRoot(fx.root, fx.config)).toBe(fx.root);
  });

  it("rejects the base itself", async () => {
    await expect(validateWorkspaceRoot(fx.base, fx.config)).rejects.toEqual(rootError("IS_BASE"));
    await expect(validateWorkspaceRoot(`${fx.base}/`, fx.config)).rejects.toEqual(rootError("IS_BASE"));
  });

  it("rejects a root outside every base", async () => {
    await expect(validateWorkspaceRoot(fx.outside, fx.config)).rejects.toEqual(rootError("NOT_IN_BASE"));
    await expect(validateWorkspaceRoot(fx.tmp, fx.config)).rejects.toEqual(rootError("NOT_IN_BASE"));
  });

  it("rejects a lexical escape out of the base", async () => {
    await expect(validateWorkspaceRoot(`${fx.base}/../outside`, fx.config)).rejects.toEqual(rootError("NOT_IN_BASE"));
  });

  it("rejects a symlink inside the base that points outside it", async () => {
    const sneaky = path.join(fx.base, "sneaky");
    await symlink(fx.outside, sneaky);
    await expect(validateWorkspaceRoot(sneaky, fx.config)).rejects.toEqual(rootError("NOT_IN_BASE"));
  });

  it("rejects relative, missing, NUL and file candidates", async () => {
    await expect(validateWorkspaceRoot("base/project", fx.config)).rejects.toEqual(rootError("RELATIVE_PATH"));
    await expect(validateWorkspaceRoot(path.join(fx.base, "nope"), fx.config)).rejects.toEqual(rootError("NOT_FOUND"));
    await expect(validateWorkspaceRoot(`${fx.root}\0`, fx.config)).rejects.toEqual(rootError("INVALID_PATH"));
    await expect(validateWorkspaceRoot(path.join(fx.root, "README.md"), fx.config)).rejects.toEqual(
      rootError("NOT_A_DIRECTORY"),
    );
  });
});

describe("assertNoOverlap", () => {
  it("rejects the same folder, a parent, or a child of an existing workspace", () => {
    expect(() => assertNoOverlap(fx.root, [fx.root])).toThrow(WorkspaceRootError);
    expect(() => assertNoOverlap(path.join(fx.root, "src"), [fx.root])).toThrow(WorkspaceRootError);
    expect(() => assertNoOverlap(fx.root, [path.join(fx.root, "src")])).toThrow(WorkspaceRootError);
  });

  it("allows the prefix sibling", () => {
    expect(() => assertNoOverlap(fx.evil, [fx.root])).not.toThrow();
  });
});

describe("createWorkspaceFolder", () => {
  it("creates <base>/<name> with mode 0o750", async () => {
    const created = await createWorkspaceFolder(fx.base, "fresh-repo_1.x", fx.config);
    expect(created).toBe(path.join(fx.base, "fresh-repo_1.x"));
    expect(await readdir(created)).toEqual([]);
    // umask can only remove bits, so the result is never wider than 0o750.
    expect((await stat(created)).mode & 0o777 & ~0o750).toBe(0);
  });

  it.each(["", ".", "..", "...", ".hidden", "-rf", "a/b", "../escape", "a\\b", "with space", "a\0b", "x".repeat(101)])(
    "rejects the name %j",
    async (name) => {
      await expect(createWorkspaceFolder(fx.base, name, fx.config)).rejects.toEqual(rootError("INVALID_NAME"));
    },
  );

  it("refuses an existing folder", async () => {
    await expect(createWorkspaceFolder(fx.base, "project", fx.config)).rejects.toEqual(rootError("ALREADY_EXISTS"));
  });

  it("refuses a base that is not configured", async () => {
    await expect(createWorkspaceFolder(fx.outside, "new", fx.config)).rejects.toEqual(rootError("NOT_A_BASE"));
    await expect(createWorkspaceFolder(fx.root, "nested", fx.config)).rejects.toEqual(rootError("NOT_A_BASE"));
  });

  it("does not create anything when the name is invalid", async () => {
    await writeFile(path.join(fx.outside, "marker"), "");
    const before = await readdir(fx.outside);
    await expect(createWorkspaceFolder(fx.base, "../outside/pwned", fx.config)).rejects.toThrow();
    expect(await readdir(fx.outside)).toEqual(before);
  });
});
