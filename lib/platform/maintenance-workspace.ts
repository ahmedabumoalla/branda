// The URL identifies the intended workspace. Only the server-signed cookie authorizes it.
export const maintenanceParam = "maintenance";
export const maintenanceHeader = "x-branda-maintenance-workspace";
export const brandPicker = "/admin/cafes";
export const workspaceStorageKey = "branda-maintenance-workspace";
// The cashier and the pager belong here too: «الدخول باسمي» leaves the dashboard for them inside the same workspace.
export const isMaintenancePath = (path: string) => /^\/(dashboard|finance|cashier|pager)(\/|$)/.test(path);

export function maintenanceRequestScope(url: URL, referer: string | null, workspace: string | undefined) {
  const isPage = isMaintenancePath(url.pathname);
  const isApi = url.pathname.startsWith("/api/");
  if (!isPage && !isApi) return { blocked: false };

  let previous: URL | undefined;
  try { if (referer) previous = new URL(referer); } catch { /* Missing origin proof */ }
  const fromPage = previous?.origin === url.origin && isMaintenancePath(previous.pathname);
  const current = url.searchParams.get(maintenanceParam);
  const previousScope = fromPage ? previous?.searchParams.get(maintenanceParam) : null;
  const scope = current ?? previousScope;
  if (scope == null) return { blocked: false };
  if (!workspace || scope !== workspace || (previousScope && previousScope !== workspace)) return { blocked: true };
  return { blocked: false, scope, canonicalize: isPage && !current };
}

/** A client request to /api/ carries the page's open workspace in its URL, as a server action does through the page URL,
 *  so it never depends on the Referer (dropped by noreferrer links and by a different local host name) */
export function withMaintenance(path: string) {
  const scope = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(maintenanceParam);
  if (!scope) return path;
  const [head, ...hash] = path.split("#");
  return `${head}${head.includes("?") ? "&" : "?"}${maintenanceParam}=${encodeURIComponent(scope)}${hash.length ? "#" + hash.join("#") : ""}`;
}
