import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Loopback only. Reach it from another machine through an SSH tunnel, never by exposing it.
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  // Make sure every package shares one copy of Yjs. Two copies break CRDT
  // type checks with "Yjs was already imported" errors.
  resolve: { dedupe: ["yjs", "y-prosemirror", "y-protocols"] },
});
