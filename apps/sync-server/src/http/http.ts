import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiError, ApiUser } from "@collab/shared";
import { AuthorizationError, WorkspacePathError, WorkspaceRootError } from "@collab/workspace-core";

/** An error that maps straight to an HTTP status and a stable code. */
export class HttpError extends Error {
  override name = "HttpError";
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface RequestContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  user: ApiUser;
}

type Handler = (ctx: RequestContext) => Promise<void>;

interface Route {
  method: string;
  pattern: RegExp;
  handler: Handler;
}

/** A deliberately small router: method + regex with named groups. */
export class Router {
  private readonly routes: Route[] = [];

  add(method: string, path: string, handler: Handler): this {
    // "/api/workspaces/:id/tree" -> /^\/api\/workspaces\/(?<id>[^/]+)\/tree$/
    const source = path.replace(/\//g, "\\/").replace(/:(\w+)/g, "(?<$1>[^/]+)");
    this.routes.push({ method, pattern: new RegExp(`^${source}$`), handler });
    return this;
  }

  match(method: string, pathname: string): { handler: Handler; params: Record<string, string> } | null {
    let pathMatched = false;
    for (const route of this.routes) {
      const m = route.pattern.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (route.method !== method) continue;
      const params: Record<string, string> = {};
      for (const [k, v] of Object.entries(m.groups ?? {})) params[k] = decodeURIComponent(v);
      return { handler: route.handler, params };
    }
    if (pathMatched) throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
    return null;
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(json);
}

const MAX_JSON_BYTES = 64 * 1024;

export async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Expected application/json.");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buf.length;
    if (size > MAX_JSON_BYTES) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body too large.");
    chunks.push(buf);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "BAD_JSON", "Request body is not valid JSON.");
  }
}

/** Reads a required string field from a parsed JSON body. */
export function stringField(body: unknown, field: string): string {
  if (typeof body === "object" && body !== null && field in body) {
    const value: unknown = (body as Record<string, unknown>)[field];
    if (typeof value === "string") return value;
  }
  throw new HttpError(400, "BAD_REQUEST", `Missing string field "${field}".`);
}

const PATH_STATUS: Partial<Record<WorkspacePathError["code"], number>> = {
  NOT_FOUND: 404,
  ALREADY_EXISTS: 409,
  TOO_LARGE: 413,
  IO_ERROR: 500,
  ROOT_CHANGED: 500,
};

/** Converts any thrown value into a JSON error response without leaking internals. */
export function sendError(res: ServerResponse, err: unknown): void {
  let status = 500;
  let body: ApiError = { error: "Internal error.", code: "INTERNAL" };

  if (err instanceof HttpError) {
    status = err.status;
    body = { error: err.message, code: err.code };
  } else if (err instanceof AuthorizationError) {
    // Non-members get 404 so workspace ids can't be probed.
    status = err.reason === "NOT_A_MEMBER" ? 404 : 403;
    body = { error: status === 404 ? "Workspace not found." : err.message, code: err.reason };
  } else if (err instanceof WorkspacePathError) {
    status = PATH_STATUS[err.code] ?? 400;
    body = { error: status === 500 ? "File operation failed." : err.message, code: err.code };
  } else if (err instanceof WorkspaceRootError) {
    status = err.code === "ALREADY_EXISTS" || err.code === "OVERLAPS_WORKSPACE" ? 409 : 400;
    body = { error: err.message, code: err.code };
  }

  if (status >= 500) console.error("request failed", err);
  if (!res.headersSent) sendJson(res, status, body);
  else res.end();
}
