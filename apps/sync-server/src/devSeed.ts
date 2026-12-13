import { mkdir, writeFile, access } from "node:fs/promises";
import path from "node:path";
import type { WorkspaceConfig, WorkspaceRepository, WorkspaceService } from "@collab/workspace-core";

const SAMPLE_FILES: Record<string, string> = {
  "README.md": "# Demo workspace\n\nOpen this folder in two browser windows and edit together.\n",
  "src/greet.ts": 'export function greet(name: string): string {\n  return `Hello, ${name}!`;\n}\n',
  "src/main.ts": 'import { greet } from "./greet";\n\nconsole.log(greet("team"));\n',
  "styles/site.css": "body {\n  font-family: system-ui, sans-serif;\n}\n",
};

/**
 * DEV ONLY. Creates `<first base>/demo` with a few sample files and a "Demo"
 * workspace led by Alice, with Bob as a member, so a fresh checkout has
 * something to open. Workspaces live in memory until step 4.
 */
export async function seedDevWorkspace(
  service: WorkspaceService,
  repo: WorkspaceRepository,
  config: WorkspaceConfig,
): Promise<void> {
  const folder = path.join(config.bases[0]!, "demo");
  const exists = await access(folder).then(
    () => true,
    () => false,
  );
  if (!exists) {
    for (const [rel, text] of Object.entries(SAMPLE_FILES)) {
      const file = path.join(folder, rel);
      await mkdir(path.dirname(file), { recursive: true, mode: 0o750 });
      await writeFile(file, text, { mode: 0o640 });
    }
  }
  const workspace = await service.createWorkspace("alice", { name: "Demo", folder: { kind: "existing", path: folder } });
  await repo.addMember(workspace.id, "bob");
  console.log(`dev: workspace "Demo" (${workspace.id}) at ${folder}; leader alice, member bob`);
}
