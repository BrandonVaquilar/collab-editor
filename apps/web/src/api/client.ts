import type { ApiError, ApiTreeEntry, ApiUser, ApiWorkspace } from "@collab/shared";

/** Error from the API, carrying its stable code (e.g. "LEADER_ONLY"). */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (data ?? {}) as Partial<ApiError>;
    throw new ApiRequestError(res.status, err.code ?? "HTTP_ERROR", err.error ?? res.statusText);
  }
  return data as T;
}

const q = (path: string) => `?path=${encodeURIComponent(path)}`;

/** Every HTTP call the client makes, in one place. The Vite dev server proxies /api to the sync server. */
export const api = {
  me: () => request<ApiUser>("GET", "/api/me"),
  devUsers: () => request<ApiUser[]>("GET", "/api/dev/users"),
  devSignIn: (userId: string) => request<ApiUser>("POST", "/api/dev/sign-in", { userId }),
  signOut: () => request<void>("POST", "/api/sign-out"),

  workspaces: () => request<ApiWorkspace[]>("GET", "/api/workspaces"),
  workspace: (id: string) => request<ApiWorkspace>("GET", `/api/workspaces/${id}`),

  tree: (id: string, path = ".") => request<ApiTreeEntry[]>("GET", `/api/workspaces/${id}/tree${q(path)}`),
  createFile: (id: string, path: string, type: "file" | "directory") =>
    request<{ path: string }>("POST", `/api/workspaces/${id}/files`, { path, type }),
  deleteFile: (id: string, path: string) => request<void>("DELETE", `/api/workspaces/${id}/files${q(path)}`),
  rename: (id: string, from: string, to: string) =>
    request<{ path: string }>("POST", `/api/workspaces/${id}/rename`, { from, to }),
};
