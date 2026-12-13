import type { ApiTreeEntry, ApiWorkspace } from "@collab/shared";
import type { RoomRegistry } from "@collab/sync-core";
import { type Member, type Workspace, type WorkspaceService, parseRelativePath } from "@collab/workspace-core";
import path from "node:path";
import type { Authenticator } from "../auth/authenticator.js";
import { DEV_USERS, DEV_USER_COOKIE } from "../auth/devAuth.js";
import { HttpError, type RequestContext, Router, readJson, sendJson, stringField } from "./http.js";

export interface RouteDeps {
  service: WorkspaceService;
  auth: Authenticator;
  registry: RoomRegistry;
  devAuth: boolean;
}

/** Room keys for a path and everything under it, so renames and deletes close stale rooms. */
function roomsUnder(workspaceId: string, relPath: string): (key: string) => boolean {
  const exact = `${workspaceId}:${relPath}`;
  return (key) => key === exact || key.startsWith(`${exact}/`);
}

/** Canonical form of a client-supplied path (validated, no trailing slash). */
function canonicalPath(raw: string): string {
  return parseRelativePath(raw).join("/") || ".";
}

async function toApiWorkspace(auth: Authenticator, workspace: Workspace, members: Member[]): Promise<ApiWorkspace> {
  return {
    id: workspace.id,
    name: workspace.name,
    folderName: path.basename(workspace.rootPath),
    leaderId: workspace.leaderId,
    archived: workspace.archivedAt !== null,
    members: await Promise.all(
      members.map(async (m) => ({
        userId: m.userId,
        name: await auth.nameOf(m.userId),
        isLeader: m.userId === workspace.leaderId,
      })),
    ),
  };
}

/** Routes that need a signed-in user. Sign-in itself is handled in app.ts. */
export function apiRoutes({ service, auth, registry }: RouteDeps): Router {
  const router = new Router();

  router.add("GET", "/api/me", async ({ res, user }) => sendJson(res, 200, user));

  router.add("GET", "/api/workspaces", async ({ res, user }) => {
    const list = await service.listFor(user.id);
    sendJson(res, 200, await Promise.all(list.map(({ workspace, members }) => toApiWorkspace(auth, workspace, members))));
  });

  router.add("GET", "/api/workspaces/:id", async ({ res, user, params }) => {
    const { workspace, members } = await service.view(user.id, params.id!);
    sendJson(res, 200, await toApiWorkspace(auth, workspace, members));
  });

  router.add("GET", "/api/workspaces/:id/tree", async ({ res, user, params, url }) => {
    const fs = await service.fsFor(user.id, params.id!, "read");
    const entries: ApiTreeEntry[] = await fs.list(url.searchParams.get("path") ?? ".");
    sendJson(res, 200, entries);
  });

  // Create a file or folder: { path, type: "file" | "directory" }
  router.add("POST", "/api/workspaces/:id/files", async ({ req, res, user, params }) => {
    const body = await readJson(req);
    const target = canonicalPath(stringField(body, "path"));
    const type = stringField(body, "type");
    const fs = await service.fsFor(user.id, params.id!, "write");
    if (type === "file") await fs.createFile(target, "");
    else if (type === "directory") await fs.mkdir(target);
    else throw new HttpError(400, "BAD_REQUEST", 'type must be "file" or "directory".');
    sendJson(res, 201, { path: target });
  });

  router.add("DELETE", "/api/workspaces/:id/files", async ({ res, user, params, url }) => {
    const target = canonicalPath(url.searchParams.get("path") ?? "");
    const fs = await service.fsFor(user.id, params.id!, "write");
    // Close open editors first so a debounced save can't recreate the file.
    await registry.closeRooms(roomsUnder(params.id!, target), 4404, "file deleted");
    await fs.delete(target);
    res.writeHead(204).end();
  });

  // Rename or move: { from, to }
  router.add("POST", "/api/workspaces/:id/rename", async ({ req, res, user, params }) => {
    const body = await readJson(req);
    const from = canonicalPath(stringField(body, "from"));
    const to = canonicalPath(stringField(body, "to"));
    const fs = await service.fsFor(user.id, params.id!, "write");
    await registry.closeRooms(roomsUnder(params.id!, from), 4404, "file renamed");
    await fs.rename(from, to);
    sendJson(res, 200, { path: to });
  });

  return router;
}

/** DEV ONLY sign-in routes (no passwords). Mounted only when devAuth is on. */
export function devRoutes(): Router {
  const router = new Router();
  router.add("GET", "/api/dev/users", async ({ res }) => sendJson(res, 200, DEV_USERS));
  return router;
}

export async function devSignIn(ctx: Omit<RequestContext, "user" | "params">): Promise<void> {
  const userId = stringField(await readJson(ctx.req), "userId");
  const user = DEV_USERS.find((u) => u.id === userId);
  if (!user) throw new HttpError(404, "NO_SUCH_USER", "Unknown dev user.");
  ctx.res.setHeader("set-cookie", `${DEV_USER_COOKIE}=${user.id}; Path=/; HttpOnly; SameSite=Lax`);
  sendJson(ctx.res, 200, user);
}

export function signOut(ctx: Omit<RequestContext, "user" | "params">): void {
  ctx.res.setHeader("set-cookie", `${DEV_USER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  ctx.res.writeHead(204).end();
}
