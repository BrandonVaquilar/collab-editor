import http from "node:http";
import { MemorySnapshotStore, RoomRegistry } from "@collab/sync-core";
import { type WorkspaceRepository, WorkspaceService, type WorkspaceConfig } from "@collab/workspace-core";
import type { Authenticator } from "./auth/authenticator.js";
import type { ServerConfig } from "./config.js";
import { FileDocStore } from "./docStore.js";
import { HttpError, type Router, sendError, sendJson } from "./http/http.js";
import { apiRoutes, devRoutes, devSignIn, signOut } from "./http/routes.js";
import { createUpgradeHandler, kickOnMembershipChanges } from "./ws/upgrade.js";

export interface AppDeps {
  config: ServerConfig;
  workspaceConfig: WorkspaceConfig;
  repo: WorkspaceRepository;
  auth: Authenticator;
}

export interface App {
  server: http.Server;
  service: WorkspaceService;
  registry: RoomRegistry;
  /** Saves open files, closes sockets and stops listening. */
  close(): Promise<void>;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Builds the HTTP + WebSocket server from its dependencies. No globals and
 * no `listen()`, so tests can build one per case against a temp folder.
 */
export function createApp({ config, workspaceConfig, repo, auth }: AppDeps): App {
  const service = new WorkspaceService(repo, workspaceConfig);
  const registry = new RoomRegistry(new FileDocStore(repo), {
    saveDelayMs: config.saveDelayMs,
    snapshots: new MemorySnapshotStore(),
  });
  const api = apiRoutes({ service, auth, registry, devAuth: config.devAuth });
  const dev: Router | null = config.devAuth ? devRoutes() : null;
  const upgrade = createUpgradeHandler({
    auth,
    service,
    registry,
    allowedOrigins: config.allowedOrigins,
    maxMessageBytes: config.maxMessageBytes,
  });
  const stopKicking = kickOnMembershipChanges(repo, registry);

  const server = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const method = req.method ?? "GET";

      if (url.pathname === "/health") {
        return sendJson(res, 200, { ok: true, rooms: registry.size, connections: registry.connectionCount });
      }

      // Cookie auth + a mutating request from a foreign site = CSRF. Browsers always send Origin on those.
      if (!SAFE_METHODS.has(method)) {
        const origin = req.headers.origin;
        if (origin !== undefined && !config.allowedOrigins.includes(origin)) {
          throw new HttpError(403, "BAD_ORIGIN", "Cross-site request refused.");
        }
      }

      if (method === "POST" && url.pathname === "/api/sign-out") return signOut({ req, res, url });
      if (dev && method === "POST" && url.pathname === "/api/dev/sign-in") return devSignIn({ req, res, url });
      const devMatch = dev?.match(method, url.pathname);
      if (devMatch) return devMatch.handler({ req, res, url, params: devMatch.params, user: { id: "", name: "" } });

      const match = api.match(method, url.pathname);
      if (!match) throw new HttpError(404, "NOT_FOUND", "Not found.");
      const user = await auth.fromRequest(req);
      if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Sign in first.");
      await match.handler({ req, res, url, params: match.params, user });
    })().catch((err: unknown) => sendError(res, err));
  });

  server.on("upgrade", (req, socket, head) => void upgrade.handle(req, socket, head));

  return {
    server,
    service,
    registry,
    async close() {
      stopKicking();
      await registry.closeAll();
      upgrade.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
