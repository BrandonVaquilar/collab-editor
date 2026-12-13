/**
 * Composition root: reads config, builds the real dependencies and starts
 * listening. All behavior lives in app.ts and the packages it wires together.
 */
import { InMemoryWorkspaceRepository, loadWorkspaceConfig } from "@collab/workspace-core";
import { createApp } from "./app.js";
import { DevAuthenticator } from "./auth/devAuth.js";
import { loadServerConfig } from "./config.js";
import { seedDevWorkspace } from "./devSeed.js";

const config = loadServerConfig();
const workspaceConfig = await loadWorkspaceConfig();
const repo = new InMemoryWorkspaceRepository();

if (!config.devAuth) {
  // Real accounts arrive in step 4; until then the server only runs in dev mode.
  throw new Error("No authenticator configured: set COLLAB_DEV_AUTH=1 for local development.");
}
const auth = new DevAuthenticator();

const app = createApp({ config, workspaceConfig, repo, auth });
await seedDevWorkspace(app.service, repo, workspaceConfig);

app.server.listen(config.port, config.host, () => {
  console.log(`sync server listening on http://${config.host}:${config.port}`);
});

let closing = false;
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  await app.close(); // saves every open file first
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
