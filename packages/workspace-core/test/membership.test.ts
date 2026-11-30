import { describe, expect, it } from "vitest";
import {
  type Action,
  LEADER_ACTIONS,
  MEMBER_ACTIONS,
  type Member,
  type Workspace,
  authorize,
} from "../src/membership.js";

const ws: Workspace = { id: "w1", name: "Demo", rootPath: "/srv/repos/demo", leaderId: "leo", archivedAt: null };
const archived: Workspace = { ...ws, archivedAt: new Date("2026-01-01") };
const member = (userId: string, workspaceId = "w1"): Member => ({ workspaceId, userId, joinedAt: new Date(0) });
const members: Member[] = [member("leo"), member("mia"), member("max"), member("eve", "other-workspace")];

const target = (type: "members.add" | "members.remove" | "leader.transfer", targetUserId: string): Action => ({
  type,
  targetUserId,
});
/** One valid instance of every action, as the leader would issue it. */
const everyAction: Action[] = [
  ...MEMBER_ACTIONS,
  "workspace.rename",
  "workspace.archive",
  target("members.add", "newbie"),
  target("members.remove", "max"),
  target("leader.transfer", "mia"),
];

const allowed = (userId: string, action: Action, w: Workspace = ws) => authorize(userId, action, w, members);

describe("authorize", () => {
  it("covers every declared action in these tests", () => {
    expect(new Set(everyAction.map((a) => (typeof a === "string" ? a : a.type)))).toEqual(
      new Set([...MEMBER_ACTIONS, ...LEADER_ACTIONS]),
    );
  });

  it.each(everyAction)("denies a non-member everything: %j", (action) => {
    expect(allowed("stranger", action)).toEqual({ allowed: false, reason: "NOT_A_MEMBER" });
    expect(allowed("", action)).toEqual({ allowed: false, reason: "NOT_A_MEMBER" });
  });

  it("does not count membership of a different workspace", () => {
    expect(allowed("eve", "file.read")).toEqual({ allowed: false, reason: "NOT_A_MEMBER" });
  });

  it.each(MEMBER_ACTIONS)("gives members full trust inside the folder: %s", (action) => {
    expect(allowed("mia", action)).toEqual({ allowed: true });
    expect(allowed("leo", action)).toEqual({ allowed: true });
  });

  it.each(everyAction.filter((a) => typeof a !== "string" || !(MEMBER_ACTIONS as readonly string[]).includes(a)))(
    "keeps leader-only actions from members: %j",
    (action) => {
      expect(allowed("mia", action)).toEqual({ allowed: false, reason: "LEADER_ONLY" });
      expect(allowed("leo", action)).toEqual({ allowed: true });
    },
  );

  it("archived: denies everything except the leader reading", () => {
    for (const action of everyAction) {
      const leaderMayRead = action === "file.read";
      expect(allowed("leo", action, archived)).toEqual(
        leaderMayRead ? { allowed: true } : { allowed: false, reason: "ARCHIVED" },
      );
      expect(allowed("mia", action, archived)).toEqual({ allowed: false, reason: "ARCHIVED" });
      expect(allowed("stranger", action, archived)).toEqual({ allowed: false, reason: "NOT_A_MEMBER" });
    }
  });

  it("the leader cannot remove themself without transferring first", () => {
    expect(allowed("leo", target("members.remove", "leo"))).toEqual({
      allowed: false,
      reason: "LEADER_MUST_TRANSFER_FIRST",
    });
  });

  it("removing requires the target to be a member", () => {
    expect(allowed("leo", target("members.remove", "stranger"))).toEqual({ allowed: false, reason: "TARGET_NOT_MEMBER" });
    expect(allowed("leo", target("members.remove", "eve"))).toEqual({ allowed: false, reason: "TARGET_NOT_MEMBER" });
  });

  it("members cannot remove each other or themselves", () => {
    expect(allowed("mia", target("members.remove", "max"))).toEqual({ allowed: false, reason: "LEADER_ONLY" });
    expect(allowed("mia", target("members.remove", "mia"))).toEqual({ allowed: false, reason: "LEADER_ONLY" });
  });

  it("transfers only to an existing member of this workspace", () => {
    expect(allowed("leo", target("leader.transfer", "mia"))).toEqual({ allowed: true });
    expect(allowed("leo", target("leader.transfer", "stranger"))).toEqual({ allowed: false, reason: "TARGET_NOT_MEMBER" });
    expect(allowed("leo", target("leader.transfer", "eve"))).toEqual({ allowed: false, reason: "TARGET_NOT_MEMBER" });
    expect(allowed("leo", target("leader.transfer", "leo"))).toEqual({ allowed: false, reason: "ALREADY_LEADER" });
    expect(allowed("mia", target("leader.transfer", "mia"))).toEqual({ allowed: false, reason: "LEADER_ONLY" });
  });

  it("refuses to add someone who is already a member", () => {
    expect(allowed("leo", target("members.add", "mia"))).toEqual({ allowed: false, reason: "ALREADY_MEMBER" });
    expect(allowed("leo", target("members.add", "leo"))).toEqual({ allowed: false, reason: "ALREADY_MEMBER" });
  });

  it("denies unknown actions from untyped callers (default deny)", () => {
    const forged: unknown = "workspace.delete";
    expect(authorize("leo", forged as Action, ws, members)).toEqual({ allowed: false, reason: "UNKNOWN_ACTION" });
    const forgedObject: unknown = { type: "fs.chmod", targetUserId: "x" };
    expect(authorize("leo", forgedObject as Action, ws, members)).toEqual({ allowed: false, reason: "UNKNOWN_ACTION" });
  });
});
