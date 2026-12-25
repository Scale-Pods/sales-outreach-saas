import { NextResponse } from 'next/server';
import { cookies, headers } from 'next/headers';
import { SupabaseClient, User } from '@supabase/supabase-js';
import { createAdminClient } from './supabase/admin';
import {
  getWorkspaceCookieName,
  readWorkspaceCookieFromHeader,
  readWorkspaceCookieFromStore,
} from './cookies';
import { developerViewForEmail, developerViewForUserId, type DeveloperView } from './developer-view';

export const WORKSPACE_COOKIE_NAME = getWorkspaceCookieName();
export const WORKSPACE_HEADER_NAME = 'x-workspace-id';

export type WorkspaceRole = 'owner' | 'admin' | 'member';

export interface Workspace {
  id: string;
  name: string;
  owner_id: string;
  created_at: string;
  physical_address?: string | null;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  owner_id: string;
  role: WorkspaceRole;
  physical_address?: string | null;
  created_at: string;
}

export interface WorkspaceMember {
  workspace_id: string;
  user_id: string;
  role: WorkspaceRole;
  created_at: string;
}

export class WorkspaceAccessError extends Error {
  status: number;
  code: string;

  constructor(
    message = 'Access to workspace revoked or denied.',
    status = 403,
    code = 'WORKSPACE_ACCESS_REVOKED'
  ) {
    super(message);
    this.name = 'WorkspaceAccessError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Normalizes WorkspaceAccessError into an explicit HTTP 403/404 response.
 */
export function handleWorkspaceError(err: unknown): NextResponse | null {
  if (err instanceof WorkspaceAccessError) {
    return NextResponse.json(
      { success: false, error: err.message, code: err.code },
      { status: err.status }
    );
  }
  return null;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeUuid(val: string | null | undefined): string | null {
  if (!val || typeof val !== 'string') return null;
  const trimmed = val.trim();
  return UUID_REGEX.test(trimmed) ? trimmed : null;
}

function parseCookieFromHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

/**
 * Extracts explicit workspace override (`x-workspace-id` / `?workspace_id=`)
 * vs. persisted browser cookie (`sp_workspace_id`).
 */
export async function resolveRequestedWorkspaceIds(request?: Request): Promise<{
  explicitId: string | null;
  cookieId: string | null;
}> {
  let explicitId: string | null = null;
  let cookieId: string | null = null;

  if (request) {
    explicitId = normalizeUuid(request.headers.get(WORKSPACE_HEADER_NAME));
    if (!explicitId) {
      try {
        const url = new URL(request.url);
        explicitId = normalizeUuid(url.searchParams.get('workspace_id'));
      } catch {
        // Ignore relative/invalid URL strings
      }
    }
    cookieId = normalizeUuid(
      readWorkspaceCookieFromHeader(request.headers.get('cookie'))
    );
  }

  if (!explicitId) {
    try {
      const hdrs = await headers();
      explicitId = normalizeUuid(hdrs.get(WORKSPACE_HEADER_NAME));
    } catch {
      // Not inside a Next.js request scope (e.g. CLI worker)
    }
  }

  if (!cookieId) {
    try {
      const store = await cookies();
      cookieId = normalizeUuid(readWorkspaceCookieFromStore(store));
    } catch {
      // Not inside a Next.js request scope
    }
  }

  return { explicitId, cookieId };
}

async function loadWorkspace(id: string): Promise<Workspace | null> {
  const { data } = await createAdminClient().from('workspaces').select('*').eq('id', id).maybeSingle();
  return (data as Workspace) || null;
}

/**
 * The caller's role, read together with their workspace. getActiveWorkspace returns a new object on every
 * request, so this only saves getWorkspaceRole a second identical read within that same request.
 */
const roleReadWithWorkspace = new WeakMap<Workspace, { userId: string; role: WorkspaceRole }>();

async function verifyMembershipForWorkspace(
  userId: string,
  workspaceId: string
): Promise<{ workspace: Workspace; role: WorkspaceRole } | null> {
  const admin = createAdminClient();
  const [{ data: ws }, { data: member }] = await Promise.all([
    admin.from('workspaces').select('*').eq('id', workspaceId).maybeSingle(),
    admin
      .from('workspace_members')
      .select('role')
      .eq('workspace_id', workspaceId)
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  if (!ws) return null;
  if (ws.owner_id === userId) {
    if (!member) {
      await admin
        .from('workspace_members')
        .upsert(
          { workspace_id: ws.id, user_id: userId, role: 'owner' },
          { onConflict: 'workspace_id,user_id' }
        );
    }
    return { workspace: ws as Workspace, role: 'owner' };
  }

  if (!member) return null;
  const role: WorkspaceRole =
    member.role === 'owner' || member.role === 'admin' ? member.role : 'member';
  roleReadWithWorkspace.set(ws as Workspace, { userId, role });
  return { workspace: ws as Workspace, role };
}

/**
 * Lists all workspaces a user actively belongs to or owns.
 */
export async function listUserWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
  // Inside a client's workspace from the developer portal: that one workspace is the whole list.
  const view = await developerViewForUserId(userId);
  if (view) {
    const ws = await loadWorkspace(view.workspaceId);
    if (ws) {
      return [
        {
          id: ws.id,
          name: ws.name,
          owner_id: ws.owner_id,
          role: 'admin',
          physical_address: ws.physical_address || null,
          created_at: ws.created_at,
        },
      ];
    }
  }
  const admin = createAdminClient();
  const [{ data: memberRows }, { data: ownedRows }] = await Promise.all([
    admin
      .from('workspace_members')
      .select('workspace_id, role, workspaces(*)')
      .eq('user_id', userId)
      .order('created_at', { ascending: true }),
    admin
      .from('workspaces')
      .select('*')
      .eq('owner_id', userId)
      .order('created_at', { ascending: true }),
  ]);

  const byId = new Map<string, WorkspaceSummary>();

  for (const row of memberRows || []) {
    const ws = (Array.isArray(row.workspaces) ? row.workspaces[0] : row.workspaces) as Workspace | null;
    if (!ws) continue;
    const role: WorkspaceRole =
      ws.owner_id === userId
        ? 'owner'
        : row.role === 'owner' || row.role === 'admin'
        ? row.role
        : 'member';
    byId.set(ws.id, {
      id: ws.id,
      name: ws.name,
      owner_id: ws.owner_id,
      role,
      physical_address: ws.physical_address || null,
      created_at: ws.created_at,
    });
  }

  for (const ws of (ownedRows || []) as Workspace[]) {
    if (!byId.has(ws.id)) {
      byId.set(ws.id, {
        id: ws.id,
        name: ws.name,
        owner_id: ws.owner_id,
        role: 'owner',
        physical_address: ws.physical_address || null,
        created_at: ws.created_at,
      });
    }
  }

  return Array.from(byId.values());
}

/**
 * Resolves the caller's verified effective role in the given workspace.
 * Throws WorkspaceAccessError(403) if the caller is no longer a member.
 */
export async function getWorkspaceRole(
  _supabase: SupabaseClient,
  workspace: Workspace,
  userId: string
): Promise<WorkspaceRole> {
  if (workspace.owner_id === userId) {
    return 'owner';
  }
  const known = roleReadWithWorkspace.get(workspace);
  if (known && known.userId === userId) return known.role;
  const admin = createAdminClient();
  const { data } = await admin
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspace.id)
    .eq('user_id', userId)
    .maybeSingle();

  if (!data) {
    const view = await developerViewForUserId(userId);
    if (view && view.workspaceId === workspace.id) return 'admin';
    throw new WorkspaceAccessError(
      'Your membership in this workspace has been revoked.',
      403,
      'WORKSPACE_ACCESS_REVOKED'
    );
  }

  if (data.role === 'owner' || data.role === 'admin') {
    return data.role;
  }
  return 'member';
}

/**
 * Enforces RBAC role membership on sensitive workspace routes.
 */
export async function requireWorkspaceRole(
  supabase: SupabaseClient,
  workspace: Workspace,
  userId: string,
  allowedRoles: WorkspaceRole[],
  actionLabel?: string
): Promise<
  | { authorized: true; role: WorkspaceRole; response: null }
  | { authorized: false; role: WorkspaceRole; response: NextResponse }
> {
  const role = await getWorkspaceRole(supabase, workspace, userId);
  if (!allowedRoles.includes(role)) {
    const reqText = allowedRoles
      .map((r) => (r === 'owner' ? 'Owner' : r === 'admin' ? 'Admin' : 'Member'))
      .join(' or ');
    return {
      authorized: false,
      role,
      response: NextResponse.json(
        {
          success: false,
          error: actionLabel
            ? `${actionLabel} requires Workspace ${reqText} permission.`
            : `Requires Workspace ${reqText} permission.`,
          code: 'FORBIDDEN',
          workspace_role: role,
          required_roles: allowedRoles,
        },
        { status: 403 }
      ),
    };
  }
  return { authorized: true, role, response: null };
}

/**
 * Retrieves the user's active workspace deterministically:
 * 1) Explicit `x-workspace-id` header or `?workspace_id=` param -> strictly verified (throws 403 if revoked/non-member).
 * 2) Browser `sp_workspace_id` cookie -> verified; if stale/revoked, falls back gracefully to another valid workspace.
 * 3) Deterministic earliest membership / owned workspace, or initializes a default workspace if zero exist.
 */
export async function getActiveWorkspace(
  supabase: SupabaseClient,
  user: User,
  request?: Request
): Promise<Workspace> {
  // Developer portal → Enter workspace: every email page acts on that client's workspace.
  const view: DeveloperView | null = await developerViewForEmail(user.email, request);
  if (view) {
    const entered = await loadWorkspace(view.workspaceId);
    if (entered) return entered;
  }

  const { explicitId, cookieId } = await resolveRequestedWorkspaceIds(request);

  if (explicitId) {
    const verified = await verifyMembershipForWorkspace(user.id, explicitId);
    if (!verified) {
      throw new WorkspaceAccessError(
        'Access to this workspace is denied or has been revoked.',
        403,
        'WORKSPACE_ACCESS_REVOKED'
      );
    }
    return verified.workspace;
  }

  if (cookieId) {
    const verified = await verifyMembershipForWorkspace(user.id, cookieId);
    if (verified) {
      return verified.workspace;
    }
    // Stale cookie (e.g. removed from team): fall through cleanly instead of causing a 403 UI loop
  }

  const admin = createAdminClient();

  // 1. Check existing memberships (ordered deterministically by earliest created_at)
  const { data: members, error: memberErr } = await admin
    .from('workspace_members')
    .select('workspace_id, role, workspaces(*)')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1);

  if (memberErr) {
    throw new Error(`Failed to resolve workspace membership: ${memberErr.message}`);
  }

  if (members && members.length > 0) {
    const first = members[0];
    if (first.workspaces) {
      return (Array.isArray(first.workspaces) ? first.workspaces[0] : first.workspaces) as Workspace;
    }

    const { data: wsById, error: wsErr } = await admin
      .from('workspaces')
      .select('*')
      .eq('id', first.workspace_id)
      .single();

    if (wsErr || !wsById) {
      throw new Error(`Failed to load workspace ${first.workspace_id}: ${wsErr?.message}`);
    }
    return wsById as Workspace;
  }

  // 2. Fallback check on workspaces where user is owner
  const { data: ownedWorkspaces, error: ownedErr } = await admin
    .from('workspaces')
    .select('*')
    .eq('owner_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1);

  if (ownedErr) {
    throw new Error(`Failed to query owned workspaces: ${ownedErr.message}`);
  }

  if (ownedWorkspaces && ownedWorkspaces.length > 0) {
    const ws = ownedWorkspaces[0] as Workspace;
    await admin
      .from('workspace_members')
      .upsert(
        {
          workspace_id: ws.id,
          user_id: user.id,
          role: 'owner',
        },
        { onConflict: 'workspace_id,user_id' }
      );
    return ws;
  }

  // 3. Provision initial workspace for brand-new user
  const displayName =
    user.user_metadata?.full_name ||
    user.email?.split('@')[0] ||
    'My';
  const workspaceName = `${displayName}'s Workspace`;

  // With the service key: signed-in users can't create workspaces themselves (migration 084).
  const { data: newWs, error: createErr } = await admin
    .from('workspaces')
    .insert({
      name: workspaceName,
      owner_id: user.id,
    })
    .select('*')
    .single();

  if (createErr || !newWs) {
    console.error('Failed to create default workspace:', createErr);
    throw new Error('Could not initialize workspace');
  }

  await admin
    .from('workspace_members')
    .upsert(
      {
        workspace_id: newWs.id,
        user_id: user.id,
        role: 'owner',
      },
      { onConflict: 'workspace_id,user_id' }
    );

  return newWs as Workspace;
}
