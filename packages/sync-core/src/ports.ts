/**
 * The edges of the sync core. The core never imports `ws`, `fs` or a
 * database; the server wires real implementations in, tests wire fakes.
 */

/** One client socket, as the room sees it. */
export interface Connection {
  /** Unique per socket. */
  readonly id: string;
  /** The signed-in user behind the socket (used to kick them on removal). */
  readonly userId: string;
  /** Read-only sockets receive updates but their edits are dropped. */
  readonly readOnly: boolean;
  send(message: Uint8Array): void;
  close(code: number, reason: string): void;
}

/** Where a room's text comes from and goes back to (the file on disk, in v1). */
export interface DocStore {
  /** Initial text for the room. Throw to refuse the room (e.g. binary file). */
  load(roomKey: string): Promise<string>;
  /** Persist the current text. Called debounced while editing and once on close. */
  save(roomKey: string, text: string): Promise<void>;
}

export interface Logger {
  warn(message: string, detail?: unknown): void;
  error(message: string, detail?: unknown): void;
}
