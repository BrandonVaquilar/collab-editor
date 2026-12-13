import { CloseCode, parseRoomId } from "@collab/shared";
import type { DocStore } from "@collab/sync-core";
import { WorkspaceFs, WorkspacePathError, type WorkspaceRepository } from "@collab/workspace-core";

/** Files above this size open as "not editable" rather than as a giant Y.Text. */
export const MAX_EDITABLE_BYTES = 2 * 1024 * 1024;

/** Why a room couldn't open, with the WebSocket close code to send. */
export class RoomRefused extends Error {
  override name = "RoomRefused";
  constructor(
    readonly closeCode: number,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/**
 * Loads a room's text from the file on disk and writes it back, always
 * through WorkspaceFs so every path is confined to the workspace folder.
 * Authorization happens before a socket gets here (see ws/upgrade.ts).
 */
export class FileDocStore implements DocStore {
  constructor(private readonly repo: WorkspaceRepository) {}

  async load(roomKey: string): Promise<string> {
    const { fs, path } = await this.locate(roomKey);
    let bytes: Buffer;
    try {
      bytes = await fs.readFile(path);
    } catch (err) {
      if (err instanceof WorkspacePathError && err.code === "TOO_LARGE") {
        throw new RoomRefused(CloseCode.NotEditable, "File is too large to edit.", { cause: err });
      }
      if (err instanceof WorkspacePathError) throw new RoomRefused(CloseCode.NotFound, err.message, { cause: err });
      throw err;
    }
    // A NUL byte in the first 8 KB is the usual sign of a binary file.
    if (bytes.subarray(0, 8192).includes(0)) throw new RoomRefused(CloseCode.NotEditable, "Binary files can't be edited.");
    return bytes.toString("utf8");
  }

  async save(roomKey: string, text: string): Promise<void> {
    const { fs, path } = await this.locate(roomKey);
    await fs.writeFile(path, text);
  }

  private async locate(roomKey: string): Promise<{ fs: WorkspaceFs; path: string }> {
    const room = parseRoomId(roomKey);
    if (!room) throw new RoomRefused(CloseCode.NotFound, "Malformed room id.");
    const workspace = await this.repo.get(room.workspaceId);
    if (!workspace) throw new RoomRefused(CloseCode.NotFound, "No such workspace.");
    return { fs: new WorkspaceFs(workspace.rootPath, { maxReadBytes: MAX_EDITABLE_BYTES }), path: room.path };
  }
}
