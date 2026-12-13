import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { CloseCode, formatRoomId } from "@collab/shared";
import { InMemoryWorkspaceRepository, type Workspace } from "@collab/workspace-core";
import { type App, createApp } from "../src/app.js";
import { DevAuthenticator } from "../src/auth/devAuth.js";
import { loadServerConfig } from "../src/config.js";

const ORIGIN = "http://127.0.0.1:5173";

let base: string;
let app: App;
let repo: InMemoryWorkspaceRepository;
let workspace: Workspace;
let http: string;
let wsUrl: string;

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "collab-server-"));
  await mkdir(path.join(base, "proj/src"), { recursive: true });
  await writeFile(path.join(base, "proj/src/a.ts"), "export const a = 1;\n");
  await writeFile(path.join(base, "proj/logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
  await writeFile(path.join(base, "secret.txt"), "outside the workspace");

  repo = new InMemoryWorkspaceRepository();
  app = createApp({
    config: { ...loadServerConfig({}), saveDelayMs: 20 },
    workspaceConfig: { bases: [base] },
    repo,
    auth: new DevAuthenticator(),
  });
  workspace = await app.service.createWorkspace("alice", { name: "Proj", folder: { kind: "existing", path: path.join(base, "proj") } });
  await repo.addMember(workspace.id, "bob");

  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const { port } = app.server.address() as AddressInfo;
  http = `http://127.0.0.1:${port}`;
  wsUrl = `ws://127.0.0.1:${port}/ws`;
});

afterEach(async () => {
  await app.close();
  await rm(base, { recursive: true, force: true });
});

function api(route: string, as: string | null, init: RequestInit = {}): Promise<Response> {
  const sep = route.includes("?") ? "&" : "?";
  return fetch(`${http}${route}${as ? `${sep}as=${as}` : ""}`, init);
}

type Outcome = { opened: true; ws: WebSocket } | { opened: false; status: number };

function openSocket(room: string, as: string, origin = ORIGIN): Promise<Outcome> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${wsUrl}/${encodeURIComponent(room)}?as=${as}`, { headers: { origin } });
    ws.on("open", () => resolve({ opened: true, ws }));
    ws.on("unexpected-response", (_req, res) => resolve({ opened: false, status: res.statusCode ?? 0 }));
  });
}

function closed(ws: WebSocket): Promise<number> {
  return new Promise((resolve) => ws.on("close", (code) => resolve(code)));
}

const room = (p: string) => formatRoomId({ workspaceId: workspace.id, path: p });

describe("HTTP API", () => {
  it("requires sign-in", async () => {
    expect((await api("/api/workspaces", null)).status).toBe(401);
  });

  it("lists only the caller's workspaces and never sends the server path", async () => {
    const res = await api("/api/workspaces", "bob");
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ name: "Proj", folderName: "proj", leaderId: "alice" });
    expect(JSON.stringify(body)).not.toContain(base);
    expect(await (await api("/api/workspaces", "carol")).json()).toEqual([]);
  });

  it("answers 404 to non-members so workspace ids can't be probed", async () => {
    expect((await api(`/api/workspaces/${workspace.id}`, "carol")).status).toBe(404);
    expect((await api(`/api/workspaces/${workspace.id}/tree`, "carol")).status).toBe(404);
    expect((await api(`/api/workspaces/no-such-id`, "carol")).status).toBe(404);
  });

  it("lists the tree and refuses paths that escape the folder", async () => {
    const tree = await (await api(`/api/workspaces/${workspace.id}/tree`, "bob")).json();
    expect(tree.map((e: { path: string }) => e.path).sort()).toEqual(["logo.png", "src"]);
    expect((await api(`/api/workspaces/${workspace.id}/tree?path=../`, "bob")).status).toBe(400);
    expect((await api(`/api/workspaces/${workspace.id}/tree?path=/etc`, "bob")).status).toBe(400);
  });

  it("refuses mutating requests from foreign origins (CSRF)", async () => {
    const res = await api(`/api/workspaces/${workspace.id}/files`, "bob", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ path: "x.ts", type: "file" }),
    });
    expect(res.status).toBe(403);
  });

  it("refuses non-JSON bodies, which a plain HTML form could send", async () => {
    const res = await api(`/api/workspaces/${workspace.id}/files`, "bob", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "path=x.ts&type=file",
    });
    expect(res.status).toBe(415);
  });

  it("creates, renames and deletes files inside the workspace only", async () => {
    const post = (route: string, body: unknown) =>
      api(route, "bob", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await post(`/api/workspaces/${workspace.id}/files`, { path: "src/b.ts", type: "file" })).status).toBe(201);
    expect((await post(`/api/workspaces/${workspace.id}/files`, { path: "../evil.ts", type: "file" })).status).toBe(400);
    expect((await post(`/api/workspaces/${workspace.id}/rename`, { from: "src/b.ts", to: "src/c.ts" })).status).toBe(200);
    expect((await post(`/api/workspaces/${workspace.id}/rename`, { from: "src/c.ts", to: "../c.ts" })).status).toBe(400);
    expect((await api(`/api/workspaces/${workspace.id}/files?path=src/c.ts`, "bob", { method: "DELETE" })).status).toBe(204);
    expect((await api(`/api/workspaces/${workspace.id}/files?path=.`, "bob", { method: "DELETE" })).status).toBe(400);
    expect(await readFile(path.join(base, "secret.txt"), "utf8")).toBe("outside the workspace");
  });
});

describe("WebSocket joins", () => {
  it("lets members in and refuses everyone else before the handshake", async () => {
    const bob = await openSocket(room("src/a.ts"), "bob");
    expect(bob.opened).toBe(true);
    if (bob.opened) bob.ws.close();

    expect(await openSocket(room("src/a.ts"), "carol")).toEqual({ opened: false, status: 404 });
    expect(await openSocket(room("src/a.ts"), "nobody")).toEqual({ opened: false, status: 401 });
    expect(await openSocket(room("src/a.ts"), "bob", "https://evil.example")).toEqual({ opened: false, status: 403 });
  });

  it("refuses room ids that escape the workspace", async () => {
    for (const bad of ["../secret.txt", "/etc/passwd", "src/../../secret.txt", ".git/config"]) {
      const outcome = await openSocket(room(bad), "bob");
      if (outcome.opened) {
        // Shape is fine but the file is refused once resolved (e.g. .git).
        expect(await closed(outcome.ws)).toBe(CloseCode.NotFound);
      } else {
        expect(outcome.status).toBe(400);
      }
    }
  });

  it("closes binary files with NotEditable and missing files with NotFound", async () => {
    const png = await openSocket(room("logo.png"), "bob");
    expect(png.opened && (await closed(png.ws))).toBe(CloseCode.NotEditable);
    const missing = await openSocket(room("nope.ts"), "bob");
    expect(missing.opened && (await closed(missing.ws))).toBe(CloseCode.NotFound);
  });

  it("kicks a member's sockets the moment they are removed", async () => {
    const bob = await openSocket(room("src/a.ts"), "bob");
    const alice = await openSocket(room("src/a.ts"), "alice");
    if (!bob.opened || !alice.opened) throw new Error("expected both sockets to open");
    const bobClosed = closed(bob.ws);

    await app.service.removeMember("alice", workspace.id, "bob");
    expect(await bobClosed).toBe(CloseCode.Forbidden);
    expect(alice.ws.readyState).toBe(WebSocket.OPEN);
    alice.ws.close();
  });

  it("closes every socket when the workspace is archived", async () => {
    const bob = await openSocket(room("src/a.ts"), "bob");
    if (!bob.opened) throw new Error("expected socket to open");
    const bobClosed = closed(bob.ws);
    await app.service.archive("alice", workspace.id);
    expect(await bobClosed).toBe(CloseCode.Archived);
  });

  it("refuses oversized messages", async () => {
    const bob = await openSocket(room("src/a.ts"), "bob");
    if (!bob.opened) throw new Error("expected socket to open");
    const done = closed(bob.ws);
    bob.ws.send(Buffer.alloc(3 * 1024 * 1024));
    expect(await done).toBe(1009); // "message too big"
  });
});
