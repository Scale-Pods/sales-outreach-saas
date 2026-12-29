/**
 * A stored file's path starts with its workspace's id. Check it before signing, downloading or deleting with
 * the service key: a row or request can carry any text, and ".." would step into another workspace's folder.
 */
export function inWorkspaceFolder(workspaceId: string, path: unknown, folder = ''): path is string {
  if (typeof path !== 'string' || !workspaceId) return false;
  if (path.includes('..') || path.includes('\\') || /%2e|%2f|%5c/i.test(path)) return false;
  return path.startsWith(folder ? `${workspaceId}/${folder}/` : `${workspaceId}/`);
}
