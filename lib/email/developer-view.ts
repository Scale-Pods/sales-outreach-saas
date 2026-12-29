/**
 * "Enter workspace" for the email pages.
 *
 * The developer portal (/admin, lib/admin/server.ts) lets a platform admin enter a client's workspace: it
 * re-signs the app session cookie (auth_token) with `viewingAs` and the client's `workspaceId`. Voice pages
 * read that cookie directly. Email pages run on the Supabase login instead, so without this they kept
 * showing the developer's own workspace.
 *
 * While a developer is inside a client's workspace, the email channel treats them as an admin of that
 * workspace: getActiveWorkspace returns it, getWorkspaceRole says 'admin', and getSessionUser hands routes a
 * server client so row-level security doesn't hide the client's rows. Every change they save is written to
 * the workspace's activity log (audit_logs) with their e-mail, like the voice side does.
 *
 * All three must hold, or nothing changes:
 *  1. the auth_token cookie verifies and carries viewingAs + a workspace id,
 *  2. its e-mail is in PLATFORM_ADMIN_EMAILS (same list as the portal gate),
 *  3. the Supabase user of the request has that same e-mail.
 */
import { jwtVerify } from 'jose';
import { getJwtSecretKey } from '@/lib/auth/jwt-secret';
import { sessionAllowed } from '@/lib/auth/sessions';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { resolveWorkspaceUsers } from '@/lib/email/workspace-users';

export interface DeveloperView {
  workspaceId: string;
  workspaceName: string;
  adminEmail: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const developerEmails = () =>
  (process.env.PLATFORM_ADMIN_EMAILS || 'info@scalepods.co')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

function tokenFromCookieHeader(header: string | null | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() === 'auth_token') {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return part.slice(i + 1).trim();
      }
    }
  }
  return null;
}

/** The view a signed app-session token describes, or null. Exported for tests. */
export async function developerViewFromToken(token: string | null | undefined): Promise<DeveloperView | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getJwtSecretKey());
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const workspaceId = typeof payload.workspaceId === 'string' ? payload.workspaceId.trim() : '';
    const viewingAs = typeof payload.viewingAs === 'string' ? payload.viewingAs : null;
    if (!email || viewingAs === null || !UUID.test(workspaceId)) return null;
    if (!developerEmails().includes(email)) return null;
    if (!(await sessionAllowed(payload as Record<string, unknown>))) return null;
    return { workspaceId, workspaceName: viewingAs, adminEmail: email };
  } catch {
    return null;
  }
}

const perRequest = new WeakMap<Request, Promise<DeveloperView | null>>();

/** Reads the app session cookie from the request, or from the Next request scope. Never throws. */
export async function readDeveloperView(request?: Request): Promise<DeveloperView | null> {
  if (request) {
    const hit = perRequest.get(request);
    if (hit) return hit;
    const p = developerViewFromToken(tokenFromCookieHeader(request.headers.get('cookie')));
    perRequest.set(request, p);
    const v = await p;
    if (v) return v;
  }
  try {
    const { cookies } = await import('next/headers');
    const store = await cookies();
    return await developerViewFromToken(store.get('auth_token')?.value);
  } catch {
    return null; // outside a request (workers, scripts)
  }
}

/** The developer view, only when the Supabase user is that same developer. */
export async function developerViewForEmail(email: string | null | undefined, request?: Request): Promise<DeveloperView | null> {
  const clean = (email || '').trim().toLowerCase();
  if (!clean) return null;
  const view = await readDeveloperView(request);
  return view && view.adminEmail === clean ? view : null;
}

/** Same, when only the Supabase user id is at hand (getWorkspaceRole, listUserWorkspaces). */
export async function developerViewForUserId(userId: string | null | undefined, request?: Request): Promise<DeveloperView | null> {
  if (!userId) return null;
  const view = await readDeveloperView(request);
  if (!view) return null;
  try {
    const users = await resolveWorkspaceUsers([userId]);
    return users.get(userId)?.email?.trim().toLowerCase() === view.adminEmail ? view : null;
  } catch {
    return null;
  }
}

const NOT_LOGGED = ['/telemetry', '/notifications/seen', '/workspace/context'];
const logged = new WeakSet<Request>();

/** One activity-log row per change a developer saves inside a client's workspace. Never throws. */
export async function logDeveloperChange(view: DeveloperView, request?: Request, db?: { from: (t: string) => any }): Promise<void> {
  if (!request || logged.has(request)) return;
  const method = (request.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  let path = '';
  try {
    path = new URL(request.url).pathname;
  } catch {
    return;
  }
  if (NOT_LOGGED.some((p) => path.includes(p))) return;
  logged.add(request);
  try {
    const client = db ?? createAdminClient();
    await client.from('audit_logs').insert({
      workspace_id: view.workspaceId,
      actor_user_id: null,
      actor_email: view.adminEmail,
      action: path.startsWith('/api/email/') ? 'admin.email_change' : 'admin.change',
      resource_type: path.startsWith('/api/email/') ? 'email_api' : 'api',
      resource_id: null,
      metadata: { method, path },
    });
  } catch {
    // the change itself already went through; the log is best effort
  }
}
