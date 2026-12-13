import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * Real browsers against the real server. Uses its own ports and a throwaway
 * workspace folder, so it never touches a running dev setup.
 */
const WEB_PORT = 5174;
const SYNC_PORT = 1334;
const workspaceRoot = process.env.E2E_WORKSPACE_ROOT ?? mkdtempSync(path.join(os.tmpdir(), "collab-e2e-"));
process.env.E2E_WORKSPACE_ROOT = workspaceRoot; // workers re-load this file; keep one folder

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm --filter @collab/sync-server start",
      url: `http://127.0.0.1:${SYNC_PORT}/health`,
      env: {
        PORT: String(SYNC_PORT),
        COLLAB_WORKSPACE_ROOTS: workspaceRoot,
        COLLAB_ALLOWED_ORIGINS: `http://127.0.0.1:${WEB_PORT}`,
        COLLAB_SAVE_DELAY_MS: "100",
      },
      reuseExistingServer: false,
    },
    {
      command: `pnpm --filter @collab/web exec vite --port ${WEB_PORT}`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { VITE_SYNC_SERVER: `http://127.0.0.1:${SYNC_PORT}` },
      reuseExistingServer: false,
    },
  ],
});
