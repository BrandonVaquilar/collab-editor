import { rmdir } from "node:fs/promises";
import type { WorkspaceConfig } from "./config.js";
import { WorkspaceFs, type WorkspaceFsOptions } from "./fileops.js";
import { type Action, type AuthDecision, type DenyReason, type Member, type Workspace, authorize } from "./membership.js";
import type { WorkspaceRepository } from "./repository.js";
import { assertNoOverlap, createWorkspaceFolder, validateWorkspaceRoot } from "./roots.js";

export class AuthorizationError extends Error {
  override name = "AuthorizationError";
  constructor(readonly reason: DenyReason) {
    super(`Not allowed: ${reason}`);
  }
}

export class InvalidWorkspaceNameError extends Error {
  override name = "InvalidWorkspaceNameError";
}

export type FolderChoice =
  /** An existing folder inside an allowed base. */
  | { kind: "existing"; path: string }
  /** A new, empty folder `<base>/<name>`. */
  | { kind: "new"; base: string; name: string };
// TODO(later step): { kind: "clone"; base; name; gitUrl } handled by the Git service.

const MAX_NAME_LENGTH = 100;

/** Display name: trimmed, 1-100 characters, no control characters. */
export function normalizeWorkspaceName(name: string): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed === "" || trimmed.length > MAX_NAME_LENGTH || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new InvalidWorkspaceNameError(`Workspace name must be 1-${MAX_NAME_LENGTH} printable characters.`);
  }
  return trimmed;
}

/**
 * Policy layer: every mutation is authorized with `authorize` before it
 * reaches the repository. Step 3's sync server calls `can()` before joining
 * a room and `fsFor()` before any file operation.
 */
export class WorkspaceService {
  constructor(
    private readonly repo: WorkspaceRepository,
    private readonly config: WorkspaceConfig,
    private readonly fsOptions: WorkspaceFsOptions = {},
  ) {}

  async createWorkspace(leaderId: string, input: { name: string; folder: FolderChoice }): Promise<Workspace> {
    if (leaderId === "") throw new AuthorizationError("NOT_A_MEMBER");
    const name = normalizeWorkspaceName(input.name);
    const active = (await this.repo.listActive()).map((w) => w.rootPath);

    if (input.folder.kind === "existing") {
      const rootPath = await validateWorkspaceRoot(input.folder.path, this.config);
      assertNoOverlap(rootPath, active);
      return this.repo.create({ name, rootPath, leaderId });
    }

    const rootPath = await createWorkspaceFolder(input.folder.base, input.folder.name, this.config);
    try {
      assertNoOverlap(rootPath, active);
    } catch (err) {
      await rmdir(rootPath).catch(() => undefined); // we just made it, so it's empty
      throw err;
    }
    return this.repo.create({ name, rootPath, leaderId });
  }

  /**
   * Decision for `userId` doing `action`. An unknown workspace is reported as
   * NOT_A_MEMBER so the answer doesn't reveal which ids exist.
   */
  async can(userId: string, workspaceId: string, action: Action): Promise<AuthDecision> {
    const workspace = await this.repo.get(workspaceId);
    if (!workspace) return { allowed: false, reason: "NOT_A_MEMBER" };
    return authorize(userId, action, workspace, await this.repo.listMembers(workspaceId));
  }

  /** Workspaces `userId` belongs to, with their members. */
  async listFor(userId: string): Promise<{ workspace: Workspace; members: Member[] }[]> {
    const workspaces = await this.repo.listForUser(userId);
    return Promise.all(workspaces.map(async (workspace) => ({ workspace, members: await this.repo.listMembers(workspace.id) })));
  }

  /** The workspace and its members, if `userId` may at least read it. */
  async view(userId: string, workspaceId: string): Promise<{ workspace: Workspace; members: Member[] }> {
    const workspace = await this.require(userId, workspaceId, "file.read");
    return { workspace, members: await this.repo.listMembers(workspaceId) };
  }

  async rename(actorId: string, workspaceId: string, name: string): Promise<Workspace> {
    await this.require(actorId, workspaceId, "workspace.rename");
    return this.repo.rename(workspaceId, normalizeWorkspaceName(name));
  }

  async addMember(actorId: string, workspaceId: string, userId: string): Promise<void> {
    await this.require(actorId, workspaceId, { type: "members.add", targetUserId: userId });
    await this.repo.addMember(workspaceId, userId);
  }

  async removeMember(actorId: string, workspaceId: string, userId: string): Promise<void> {
    await this.require(actorId, workspaceId, { type: "members.remove", targetUserId: userId });
    await this.repo.removeMember(workspaceId, userId, actorId);
  }

  async transferLeadership(actorId: string, workspaceId: string, userId: string): Promise<Workspace> {
    await this.require(actorId, workspaceId, { type: "leader.transfer", targetUserId: userId });
    return this.repo.setLeader(workspaceId, userId);
  }

  /** Stops sharing. Never deletes files. */
  async archive(actorId: string, workspaceId: string): Promise<Workspace> {
    await this.require(actorId, workspaceId, "workspace.archive");
    return this.repo.archive(workspaceId, actorId);
  }

  /** A WorkspaceFs for `userId`, after checking they may read (or write). */
  async fsFor(userId: string, workspaceId: string, access: "read" | "write"): Promise<WorkspaceFs> {
    const workspace = await this.require(userId, workspaceId, access === "write" ? "file.write" : "file.read");
    return new WorkspaceFs(workspace.rootPath, this.fsOptions);
  }

  private async require(userId: string, workspaceId: string, action: Action): Promise<Workspace> {
    const workspace = await this.repo.get(workspaceId);
    if (!workspace) throw new AuthorizationError("NOT_A_MEMBER");
    const decision = authorize(userId, action, workspace, await this.repo.listMembers(workspaceId));
    if (!decision.allowed) throw new AuthorizationError(decision.reason);
    return workspace;
  }
}
