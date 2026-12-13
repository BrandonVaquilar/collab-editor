import { DEFAULT_SYNC_PORT } from "@collab/shared";

export interface ServerConfig {
  host: string;
  port: number;
  /** Browser origins allowed to open sockets and call mutating endpoints. */
  allowedOrigins: readonly string[];
  /** Dev-only sign-in by name (no passwords). Never enabled in production. */
  devAuth: boolean;
  /** Save a file this long after the last keystroke. */
  saveDelayMs: number;
  /** Largest WebSocket message accepted (bytes). */
  maxMessageBytes: number;
}

/** Reads server settings from the environment. Workspace bases are read separately by workspace-core. */
export function loadServerConfig(env: Readonly<Record<string, string | undefined>> = process.env): ServerConfig {
  const production = env.NODE_ENV === "production";
  const origins = (env.COLLAB_ALLOWED_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const devAuth = env.COLLAB_DEV_AUTH === "1" || (!production && env.COLLAB_DEV_AUTH !== "0");
  if (production && devAuth) throw new Error("COLLAB_DEV_AUTH cannot be enabled in production.");

  return {
    // Loopback only by default; a reverse proxy fronts this in production.
    host: env.HOST ?? "127.0.0.1",
    port: Number(env.PORT ?? DEFAULT_SYNC_PORT),
    allowedOrigins: origins,
    devAuth,
    saveDelayMs: Number(env.COLLAB_SAVE_DELAY_MS ?? 500),
    maxMessageBytes: Number(env.COLLAB_MAX_MESSAGE_BYTES ?? 2 * 1024 * 1024),
  };
}
