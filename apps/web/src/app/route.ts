/** The URL is the state: `?w=<workspaceId>&f=<path>`, so links to a file are shareable. */
export interface Route {
  workspaceId: string | null;
  path: string | null;
}

export function readRoute(): Route {
  const params = new URL(window.location.href).searchParams;
  return { workspaceId: params.get("w"), path: params.get("f") };
}

export function writeRoute({ workspaceId, path }: Route): void {
  const url = new URL(window.location.href);
  url.search = "";
  if (workspaceId) url.searchParams.set("w", workspaceId);
  if (workspaceId && path) url.searchParams.set("f", path);
  if (url.href !== window.location.href) window.history.pushState(null, "", url);
}
