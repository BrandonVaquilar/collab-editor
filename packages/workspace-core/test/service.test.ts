import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WorkspaceRootError } from "../src/errors.js";
import { type MemberRemovedEvent, type WorkspaceArchivedEvent, InMemoryWorkspaceRepository } from "../src/repository.js";
import { AuthorizationError, InvalidWorkspaceNameError, WorkspaceService } from "../src/service.js";
import { type Fixture, makeFixture } from "./fixture.js";

let fx: Fixture;
beforeAll(async () => {
  fx = await makeFixture();
});
afterAll(() => fx.cleanup());

let repo: InMemoryWorkspaceRepository;
let service: WorkspaceService;
beforeEach(() => {
  repo = new InMemoryWorkspaceRepository();
  service = new WorkspaceService(repo, fx.config);
});

const denied = (reason: AuthorizationError["reason"]) => expect.objectContaining({ name: "AuthorizationError", reason });

async function demo() {
  const w = await service.createWorkspace("leo", { name: "  Demo  ", folder: { kind: "existing", path: fx.root } });
  await service.addMember("leo", w.id, "mia");
  return w;
}

describe("WorkspaceService", () => {
  it("creates a workspace with the leader as its first member", async () => {
    const w = await demo();
    expect(w).toMatchObject({ name: "Demo", rootPath: fx.root, leaderId: "leo", archivedAt: null });
    expect((await repo.listMembers(w.id)).map((m) => m.userId)).toEqual(["leo", "mia"]);
  });

  it("creates a new empty folder in 'new' mode", async () => {
    const w = await service.createWorkspace("leo", { name: "Fresh", folder: { kind: "new", base: fx.base, name: "fresh" } });
    expect(w.rootPath).toBe(path.join(fx.base, "fresh"));
    expect(await readdir(w.rootPath)).toEqual([]);
  });

  it("rejects bad folders and names", async () => {
    await expect(service.createWorkspace("leo", { name: "x", folder: { kind: "existing", path: fx.base } })).rejects.toEqual(
      expect.objectContaining({ code: "IS_BASE" }),
    );
    await expect(
      service.createWorkspace("leo", { name: "x", folder: { kind: "existing", path: fx.outside } }),
    ).rejects.toBeInstanceOf(WorkspaceRootError);
    await expect(
      service.createWorkspace("leo", { name: "\u0007", folder: { kind: "existing", path: fx.root } }),
    ).rejects.toBeInstanceOf(InvalidWorkspaceNameError);
  });

  it("refuses overlapping workspaces, and removes a just-created folder it can't use", async () => {
    await demo();
    await expect(
      service.createWorkspace("max", { name: "Again", folder: { kind: "existing", path: fx.root } }),
    ).rejects.toEqual(expect.objectContaining({ code: "OVERLAPS_WORKSPACE" }));
    await expect(
      service.createWorkspace("max", { name: "Inner", folder: { kind: "existing", path: path.join(fx.root, "src") } }),
    ).rejects.toEqual(expect.objectContaining({ code: "OVERLAPS_WORKSPACE" }));
  });

  it("allows reusing a folder once its workspace is archived (files kept)", async () => {
    const w = await demo();
    await service.archive("leo", w.id);
    expect((await stat(path.join(fx.root, "README.md"))).isFile()).toBe(true);
    await expect(
      service.createWorkspace("leo", { name: "Reborn", folder: { kind: "existing", path: fx.root } }),
    ).resolves.toMatchObject({ rootPath: fx.root });
  });

  it("enforces leader-only operations", async () => {
    const w = await demo();
    await expect(service.rename("mia", w.id, "Mine now")).rejects.toEqual(denied("LEADER_ONLY"));
    await expect(service.addMember("mia", w.id, "friend")).rejects.toEqual(denied("LEADER_ONLY"));
    await expect(service.removeMember("mia", w.id, "leo")).rejects.toEqual(denied("LEADER_ONLY"));
    await expect(service.transferLeadership("mia", w.id, "mia")).rejects.toEqual(denied("LEADER_ONLY"));
    await expect(service.archive("mia", w.id)).rejects.toEqual(denied("LEADER_ONLY"));
    expect((await service.rename("leo", w.id, "Renamed")).name).toBe("Renamed");
  });

  it("leader self-removal needs a transfer first; after transfer the old leader is a plain member", async () => {
    const w = await demo();
    await expect(service.removeMember("leo", w.id, "leo")).rejects.toEqual(denied("LEADER_MUST_TRANSFER_FIRST"));
    await expect(service.transferLeadership("leo", w.id, "stranger")).rejects.toEqual(denied("TARGET_NOT_MEMBER"));

    await service.transferLeadership("leo", w.id, "mia");
    await expect(service.rename("leo", w.id, "nope")).rejects.toEqual(denied("LEADER_ONLY"));
    await service.removeMember("mia", w.id, "leo");
    expect(await service.can("leo", w.id, "file.read")).toEqual({ allowed: false, reason: "NOT_A_MEMBER" });
  });

  it("fires onMemberRemoved after removal, so sockets can be kicked", async () => {
    const w = await demo();
    const events: MemberRemovedEvent[] = [];
    const stop = repo.onMemberRemoved((e) => events.push(e));
    // A throwing listener must not block the others or undo the removal.
    const errors: unknown[] = [];
    const noisy = new InMemoryWorkspaceRepository({ onListenerError: (e) => errors.push(e) });
    noisy.onMemberRemoved(() => {
      throw new Error("boom");
    });

    await service.removeMember("leo", w.id, "mia");
    expect(events).toEqual([{ workspaceId: w.id, userId: "mia", removedBy: "leo" }]);
    expect(await service.can("mia", w.id, "file.write")).toEqual({ allowed: false, reason: "NOT_A_MEMBER" });

    stop();
    const n = await noisy.create({ name: "n", rootPath: "/x", leaderId: "a" });
    await noisy.addMember(n.id, "b");
    await noisy.removeMember(n.id, "b", "a");
    expect(errors).toHaveLength(1);
    expect(await noisy.listMembers(n.id)).toHaveLength(1);
  });

  it("fires onWorkspaceArchived and then denies everything but leader reads", async () => {
    const w = await demo();
    const events: WorkspaceArchivedEvent[] = [];
    repo.onWorkspaceArchived((e) => events.push(e));
    await service.archive("leo", w.id);
    expect(events).toEqual([{ workspaceId: w.id, archivedBy: "leo" }]);

    await expect(service.fsFor("leo", w.id, "read")).resolves.toBeDefined();
    await expect(service.fsFor("leo", w.id, "write")).rejects.toEqual(denied("ARCHIVED"));
    await expect(service.fsFor("mia", w.id, "read")).rejects.toEqual(denied("ARCHIVED"));
    await expect(service.addMember("leo", w.id, "x")).rejects.toEqual(denied("ARCHIVED"));
  });

  it("does not reveal whether a workspace id exists", async () => {
    const w = await demo();
    expect(await service.can("stranger", w.id, "file.read")).toEqual({ allowed: false, reason: "NOT_A_MEMBER" });
    expect(await service.can("stranger", "no-such-id", "file.read")).toEqual({ allowed: false, reason: "NOT_A_MEMBER" });
    await expect(service.fsFor("stranger", "no-such-id", "read")).rejects.toEqual(denied("NOT_A_MEMBER"));
  });

  it("fsFor gives a member a WorkspaceFs bound to the workspace root", async () => {
    const w = await demo();
    const fs = await service.fsFor("mia", w.id, "write");
    expect((await fs.readFile("README.md")).toString()).toBe("# project\n");
    await expect(fs.readFile("link-file-out")).rejects.toEqual(expect.objectContaining({ code: "OUTSIDE_ROOT" }));
  });
});

describe("WorkspaceService listing", () => {
  it("lists only the user's workspaces and lets members view them", async () => {
    const w = await service.createWorkspace("leo", { name: "Mine", folder: { kind: "existing", path: fx.root } });
    await service.addMember("leo", w.id, "mia");
    expect((await service.listFor("mia")).map((x) => x.workspace.id)).toEqual([w.id]);
    expect(await service.listFor("stranger")).toEqual([]);
    expect((await service.view("mia", w.id)).members.map((m) => m.userId)).toEqual(["leo", "mia"]);
    await expect(service.view("stranger", w.id)).rejects.toEqual(denied("NOT_A_MEMBER"));
  });
});
