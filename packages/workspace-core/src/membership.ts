export interface Workspace {
  readonly id: string;
  readonly name: string;
  /** Resolved absolute path from validateWorkspaceRoot. */
  readonly rootPath: string;
  /** Exactly one leader. The leader is also always a member. */
  readonly leaderId: string;
  /** Set when archived. Archiving stops sharing; files are never deleted. */
  readonly archivedAt: Date | null;
}

export interface Member {
  readonly workspaceId: string;
  readonly userId: string;
  readonly joinedAt: Date;
}

/** Full trust inside the folder. */
export const MEMBER_ACTIONS = ["file.read", "file.write", "terminal.open", "agent.connect"] as const;
/** Workspace administration. */
export const LEADER_ACTIONS = [
  "workspace.rename",
  "members.add",
  "members.remove",
  "leader.transfer",
  "workspace.archive",
] as const;

export type MemberActionName = (typeof MEMBER_ACTIONS)[number];
export type LeaderActionName = (typeof LEADER_ACTIONS)[number];
export type ActionName = MemberActionName | LeaderActionName;

/** Actions about another user carry that user, so the rules can check them. */
export type Action =
  | MemberActionName
  | "workspace.rename"
  | "workspace.archive"
  | { type: "members.add"; targetUserId: string }
  | { type: "members.remove"; targetUserId: string }
  | { type: "leader.transfer"; targetUserId: string };

export type DenyReason =
  | "NOT_A_MEMBER"
  | "LEADER_ONLY"
  | "ARCHIVED"
  | "UNKNOWN_ACTION"
  | "ALREADY_MEMBER"
  | "TARGET_NOT_MEMBER"
  /** The leader tried to remove themself; they must transfer leadership first. */
  | "LEADER_MUST_TRANSFER_FIRST"
  | "ALREADY_LEADER";

export type AuthDecision = { allowed: true } | { allowed: false; reason: DenyReason };

const ALLOW: AuthDecision = Object.freeze({ allowed: true });
const deny = (reason: DenyReason): AuthDecision => ({ allowed: false, reason });

const memberActions: ReadonlySet<string> = new Set(MEMBER_ACTIONS);
const leaderActions: ReadonlySet<string> = new Set(LEADER_ACTIONS);

export function actionName(action: Action): ActionName {
  return typeof action === "string" ? action : action.type;
}

/**
 * Pure authorization check. Default deny: anything not explicitly allowed
 * below is refused. `members` may include other workspaces' rows; only
 * rows for `workspace.id` count.
 */
export function authorize(
  userId: string,
  action: Action,
  workspace: Workspace,
  members: readonly Member[],
): AuthDecision {
  // Runtime guard for callers outside the type system (e.g. a parsed socket message).
  const name: string = typeof action === "string" ? action : action?.type;
  if (!memberActions.has(name) && !leaderActions.has(name)) return deny("UNKNOWN_ACTION");

  const isMemberOf = (id: string) =>
    id !== "" && (id === workspace.leaderId || members.some((m) => m.workspaceId === workspace.id && m.userId === id));

  if (!isMemberOf(userId)) return deny("NOT_A_MEMBER");
  const isLeader = userId === workspace.leaderId;

  if (workspace.archivedAt !== null) {
    return isLeader && name === "file.read" ? ALLOW : deny("ARCHIVED");
  }

  if (memberActions.has(name)) return ALLOW;
  if (!isLeader) return deny("LEADER_ONLY");
  if (typeof action === "string") return ALLOW; // workspace.rename, workspace.archive

  const target = action.targetUserId;
  switch (action.type) {
    case "members.add":
      return isMemberOf(target) ? deny("ALREADY_MEMBER") : ALLOW;
    case "members.remove":
      if (target === userId) return deny("LEADER_MUST_TRANSFER_FIRST");
      return isMemberOf(target) ? ALLOW : deny("TARGET_NOT_MEMBER");
    case "leader.transfer":
      if (target === userId) return deny("ALREADY_LEADER");
      return isMemberOf(target) ? ALLOW : deny("TARGET_NOT_MEMBER");
  }
}
