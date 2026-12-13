import { randomUUID } from "node:crypto";
import type { Member, Workspace } from "./membership.js";

export interface MemberRemovedEvent {
  workspaceId: string;
  userId: string;
  removedBy: string;
}

export interface WorkspaceArchivedEvent {
  workspaceId: string;
  archivedBy: string;
}

export type Unsubscribe = () => void;

/**
 * Storage only; no permission checks (WorkspaceService does those).
 * Step 4 replaces the in-memory version with Postgres behind this interface.
 * Events fire after the change is committed, so a listener (the sync server
 * in step 3) can close that user's sockets immediately.
 */
export interface WorkspaceRepository {
  create(input: { name: string; rootPath: string; leaderId: string }): Promise<Workspace>;
  get(workspaceId: string): Promise<Workspace | null>;
  listActive(): Promise<Workspace[]>;
  /** Workspaces the user is a member of (archived ones included). */
  listForUser(userId: string): Promise<Workspace[]>;
  listMembers(workspaceId: string): Promise<Member[]>;
  addMember(workspaceId: string, userId: string): Promise<Member>;
  removeMember(workspaceId: string, userId: string, removedBy: string): Promise<void>;
  setLeader(workspaceId: string, userId: string): Promise<Workspace>;
  rename(workspaceId: string, name: string): Promise<Workspace>;
  archive(workspaceId: string, archivedBy: string): Promise<Workspace>;
  onMemberRemoved(listener: (event: MemberRemovedEvent) => void): Unsubscribe;
  onWorkspaceArchived(listener: (event: WorkspaceArchivedEvent) => void): Unsubscribe;
}

export class RepositoryError extends Error {
  override name = "RepositoryError";
  constructor(
    readonly code: "WORKSPACE_NOT_FOUND" | "MEMBER_NOT_FOUND" | "ALREADY_MEMBER",
    message: string,
  ) {
    super(message);
  }
}

class Listeners<E> {
  private readonly set = new Set<(event: E) => void>();
  constructor(private readonly onError: (err: unknown) => void) {}

  add(listener: (event: E) => void): Unsubscribe {
    this.set.add(listener);
    return () => this.set.delete(listener);
  }

  /** One failing listener must not stop the others (or undo the change). */
  emit(event: E): void {
    for (const listener of this.set) {
      try {
        listener(event);
      } catch (err) {
        this.onError(err);
      }
    }
  }
}

export interface InMemoryRepositoryOptions {
  now?: () => Date;
  newId?: () => string;
  onListenerError?: (err: unknown) => void;
}

export class InMemoryWorkspaceRepository implements WorkspaceRepository {
  private readonly workspaces = new Map<string, Workspace>();
  /** workspaceId -> userId -> Member */
  private readonly members = new Map<string, Map<string, Member>>();
  private readonly removed: Listeners<MemberRemovedEvent>;
  private readonly archived: Listeners<WorkspaceArchivedEvent>;
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(options: InMemoryRepositoryOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? randomUUID;
    const onError = options.onListenerError ?? ((err) => console.error("workspace event listener failed", err));
    this.removed = new Listeners(onError);
    this.archived = new Listeners(onError);
  }

  async create(input: { name: string; rootPath: string; leaderId: string }): Promise<Workspace> {
    const workspace: Workspace = Object.freeze({ id: this.newId(), ...input, archivedAt: null });
    this.workspaces.set(workspace.id, workspace);
    const leader: Member = Object.freeze({ workspaceId: workspace.id, userId: input.leaderId, joinedAt: this.now() });
    this.members.set(workspace.id, new Map([[input.leaderId, leader]]));
    return workspace;
  }

  async get(workspaceId: string): Promise<Workspace | null> {
    return this.workspaces.get(workspaceId) ?? null;
  }

  async listActive(): Promise<Workspace[]> {
    return [...this.workspaces.values()].filter((w) => w.archivedAt === null);
  }

  async listForUser(userId: string): Promise<Workspace[]> {
    return [...this.workspaces.values()].filter((w) => this.members.get(w.id)?.has(userId));
  }

  async listMembers(workspaceId: string): Promise<Member[]> {
    return [...(this.members.get(workspaceId)?.values() ?? [])];
  }

  async addMember(workspaceId: string, userId: string): Promise<Member> {
    const roster = this.roster(workspaceId);
    if (roster.has(userId)) throw new RepositoryError("ALREADY_MEMBER", "User is already a member.");
    const member: Member = Object.freeze({ workspaceId, userId, joinedAt: this.now() });
    roster.set(userId, member);
    return member;
  }

  async removeMember(workspaceId: string, userId: string, removedBy: string): Promise<void> {
    if (!this.roster(workspaceId).delete(userId)) {
      throw new RepositoryError("MEMBER_NOT_FOUND", "User is not a member.");
    }
    this.removed.emit({ workspaceId, userId, removedBy });
  }

  async setLeader(workspaceId: string, userId: string): Promise<Workspace> {
    if (!this.roster(workspaceId).has(userId)) {
      throw new RepositoryError("MEMBER_NOT_FOUND", "New leader must be a member.");
    }
    return this.update(workspaceId, { leaderId: userId });
  }

  async rename(workspaceId: string, name: string): Promise<Workspace> {
    return this.update(workspaceId, { name });
  }

  async archive(workspaceId: string, archivedBy: string): Promise<Workspace> {
    const workspace = this.update(workspaceId, { archivedAt: this.now() });
    this.archived.emit({ workspaceId, archivedBy });
    return workspace;
  }

  onMemberRemoved(listener: (event: MemberRemovedEvent) => void): Unsubscribe {
    return this.removed.add(listener);
  }

  onWorkspaceArchived(listener: (event: WorkspaceArchivedEvent) => void): Unsubscribe {
    return this.archived.add(listener);
  }

  private roster(workspaceId: string): Map<string, Member> {
    const roster = this.members.get(workspaceId);
    if (!roster) throw new RepositoryError("WORKSPACE_NOT_FOUND", "Workspace not found.");
    return roster;
  }

  private update(workspaceId: string, patch: Partial<Omit<Workspace, "id">>): Workspace {
    const current = this.workspaces.get(workspaceId);
    if (!current) throw new RepositoryError("WORKSPACE_NOT_FOUND", "Workspace not found.");
    const next: Workspace = Object.freeze({ ...current, ...patch });
    this.workspaces.set(workspaceId, next);
    return next;
  }
}
