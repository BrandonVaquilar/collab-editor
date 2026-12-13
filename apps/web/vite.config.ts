import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const SYNC_SERVER = process.env.VITE_SYNC_SERVER ?? "http://127.0.0.1:1234";

export default defineConfig({
  plugins: [react()],
  server: {
    // Loopback only. Reach it from another machine through an SSH tunnel, never by exposing it.
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    // Same origin for the page, the API and the sockets, so the session cookie just works.
    proxy: {
      "/api": SYNC_SERVER,
      "/ws": { target: SYNC_SERVER, ws: true },
    },
  },
  // Make sure every package shares one copy of Yjs. Two copies break CRDT
  // type checks with "Yjs was already imported" errors.
  resolve: { dedupe: ["yjs", "y-protocols", "@codemirror/state", "@codemirror/view"] },
});
