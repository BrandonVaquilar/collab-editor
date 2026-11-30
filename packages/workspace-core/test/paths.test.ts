import { mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WorkspacePathError } from "../src/errors.js";
import { parseRelativePath, resolveInWorkspace } from "../src/paths.js";
import { type Fixture, makeFixture } from "./fixture.js";

let fx: Fixture;
beforeAll(async () => {
  fx = await makeFixture();
});
afterAll(() => fx.cleanup());

const pathError = (code: WorkspacePathError["code"]) => expect.objectContaining({ name: "WorkspacePathError", code });
const mustExist = (rel: string) => resolveInWorkspace(fx.root, rel, { mode: "mustExist" });
const forCreate = (rel: string) => resolveInWorkspace(fx.root, rel, { mode: "forCreate" });

describe("lexical attacks (rejected before touching the disk)", () => {
  it.each([
    ["../", "TRAVERSAL"],
    ["..", "TRAVERSAL"],
    ["../outside/secret.txt", "TRAVERSAL"],
    ["a/../../x", "TRAVERSAL"],
    ["src/../../outside", "TRAVERSAL"],
    ["src/..", "TRAVERSAL"],
    ["/etc/passwd", "ABSOLUTE_PATH"],
    ["//etc/passwd", "ABSOLUTE_PATH"],
    ["src/a.ts\0.png", "NUL_BYTE"],
    ["\0", "NUL_BYTE"],
    ["..\\..\\outside", "BACKSLASH"],
    ["src\\a.ts", "BACKSLASH"],
    ["", "EMPTY_PATH"],
    ["src//a.ts", "EMPTY_SEGMENT"],
    ["./src", "DOT_SEGMENT"],
    ["src/./a.ts", "DOT_SEGMENT"],
  ] as const)("%j → %s", async (rel, code) => {
    expect(() => parseRelativePath(rel)).toThrow(WorkspacePathError);
    await expect(mustExist(rel)).rejects.toEqual(pathError(code));
    await expect(forCreate(rel)).rejects.toEqual(pathError(code));
  });

  it("rejects non-string input from untyped callers", async () => {
    const notAString: unknown = 42;
    expect(() => parseRelativePath(notAString as string)).toThrow(WorkspacePathError);
  });

  it("accepts '.' for the root and one trailing slash", async () => {
    expect(await mustExist(".")).toBe(fx.root);
    expect(await mustExist("src/")).toBe(path.join(fx.root, "src"));
  });
});

describe("percent-encodings are literal names, never decoded", () => {
  it("%2e%2e%2f is a file name inside the root, not '../'", async () => {
    const resolved = await forCreate("%2e%2e%2f");
    expect(resolved).toBe(path.join(fx.root, "%2e%2e%2f"));
    expect(path.dirname(resolved)).toBe(fx.root);
  });

  it("an encoded traversal to a real outside file is just a missing file", async () => {
    await expect(mustExist("%2e%2e%2foutside%2fsecret.txt")).rejects.toEqual(pathError("NOT_FOUND"));
    await expect(mustExist("%2e%2e/%2e%2e/outside/secret.txt")).rejects.toEqual(pathError("NOT_FOUND"));
  });

  it("a real file literally named with percent-escapes is reachable by that name", async () => {
    await writeFile(path.join(fx.root, "100%25.txt"), "literal");
    expect(await mustExist("100%25.txt")).toBe(path.join(fx.root, "100%25.txt"));
    await expect(mustExist("100%.txt")).rejects.toEqual(pathError("NOT_FOUND"));
  });
});

describe("symlinks", () => {
  it("allows a symlinked file that points inside", async () => {
    expect(await mustExist("link-file-inside")).toBe(path.join(fx.root, "src", "a.ts"));
  });

  it("allows a symlinked dir that points inside", async () => {
    expect(await mustExist("link-dir-inside/a.ts")).toBe(path.join(fx.root, "src", "a.ts"));
    expect(await forCreate("link-dir-inside/new.ts")).toBe(path.join(fx.root, "src", "new.ts"));
  });

  it("rejects a symlinked file escaping the root", async () => {
    await expect(mustExist("link-file-out")).rejects.toEqual(pathError("OUTSIDE_ROOT"));
    await expect(forCreate("link-file-out")).rejects.toEqual(pathError("OUTSIDE_ROOT"));
  });

  it("rejects a symlinked dir escaping the root", async () => {
    await expect(mustExist("link-dir-out")).rejects.toEqual(pathError("OUTSIDE_ROOT"));
    await expect(mustExist("link-dir-out/secret.txt")).rejects.toEqual(pathError("OUTSIDE_ROOT"));
  });

  it("rejects creating inside a symlinked dir that escapes", async () => {
    await expect(forCreate("link-dir-out/new.txt")).rejects.toEqual(pathError("OUTSIDE_ROOT"));
    await expect(forCreate("link-dir-out/deep/er/new.txt")).rejects.toEqual(pathError("OUTSIDE_ROOT"));
  });

  it("rejects a symlink to the prefix sibling (project → project-evil)", async () => {
    await expect(mustExist("link-sibling/stolen.txt")).rejects.toEqual(pathError("OUTSIDE_ROOT"));
  });

  it("rejects creating through a dangling symlink that points outside", async () => {
    await expect(forCreate("link-dangling-out")).rejects.toEqual(pathError("DANGLING_SYMLINK"));
    await expect(forCreate("link-dangling-out/child")).rejects.toEqual(pathError("DANGLING_SYMLINK"));
  });

  it("rejects a symlink loop", async () => {
    await symlink("loop-b", path.join(fx.root, "loop-a"));
    await symlink("loop-a", path.join(fx.root, "loop-b"));
    await expect(mustExist("loop-a")).rejects.toEqual(pathError("SYMLINK_LOOP"));
  });

  it("with followFinalSymlink: false, returns the link itself but still resolves parents", async () => {
    const opts = { mode: "mustExist", followFinalSymlink: false } as const;
    expect(await resolveInWorkspace(fx.root, "link-file-out", opts)).toBe(path.join(fx.root, "link-file-out"));
    await expect(resolveInWorkspace(fx.root, "link-dir-out/secret.txt", opts)).rejects.toEqual(pathError("OUTSIDE_ROOT"));
  });

  it("detects a root that has been swapped for a symlink", async () => {
    const victim = path.join(fx.base, "swapped");
    await mkdir(path.join(fx.tmp, "elsewhere"));
    await symlink(path.join(fx.tmp, "elsewhere"), victim);
    await expect(resolveInWorkspace(victim, "x", { mode: "forCreate" })).rejects.toEqual(pathError("ROOT_CHANGED"));
  });
});

describe(".git is blocked by default", () => {
  it.each([".git", ".git/HEAD", ".git/hooks/pre-commit", "src/.git/config", ".GIT/hooks/x", "sub/.Git"])(
    "%j",
    async (rel) => {
      await expect(mustExist(rel)).rejects.toEqual(pathError("GIT_BLOCKED"));
      await expect(forCreate(rel)).rejects.toEqual(pathError("GIT_BLOCKED"));
    },
  );

  it("blocks a symlink inside the root that points into .git", async () => {
    await expect(mustExist("link-to-git/HEAD")).rejects.toEqual(pathError("GIT_BLOCKED"));
    await expect(forCreate("link-to-git/hooks/post-checkout")).rejects.toEqual(pathError("GIT_BLOCKED"));
  });

  it("does not block names that merely contain 'git'", async () => {
    await expect(forCreate(".gitignore")).resolves.toBe(path.join(fx.root, ".gitignore"));
    await expect(forCreate(".github/workflows/ci.yml")).resolves.toBe(path.join(fx.root, ".github/workflows/ci.yml"));
  });

  it("can be allowed explicitly for a future Git service", async () => {
    const opts = { mode: "mustExist", allowGit: true } as const;
    expect(await resolveInWorkspace(fx.root, ".git/HEAD", opts)).toBe(path.join(fx.root, ".git", "HEAD"));
  });
});
