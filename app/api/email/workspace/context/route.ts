import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import {
  getActiveWorkspace,
  getWorkspaceRole,
  handleWorkspaceError,
  listUserWorkspaces,
  resolveRequestedWorkspaceIds,
} from '@/lib/email/workspace';
import {
  getWorkspaceCookieName,
  parseCookieValue,
  setWorkspaceCookie,
} from '@/lib/email/cookies';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user, developerView } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const [{ cookieId }, workspace] = await Promise.all([
      resolveRequestedWorkspaceIds(request),
      getActiveWorkspace(supabase, user, request),
    ]);
    const hasCurrentHostCookie = Boolean(
      parseCookieValue(request.headers.get('cookie'), getWorkspaceCookieName())
    );
    const [role, workspaces] = await Promise.all([
      getWorkspaceRole(supabase, workspace, user.id),
      listUserWorkspaces(user.id),
    ]);

    // Inside a client's workspace from the developer portal: not a revoked membership, and the remembered
    // workspace (cookie) stays the developer's own for when they leave.
    const revokedFallback = !developerView && Boolean(cookieId && cookieId !== workspace.id);
    const res = NextResponse.json({
      success: true,
      workspace: {
        id: workspace.id,
        name: workspace.name,
        owner_id: workspace.owner_id,
        physical_address: workspace.physical_address || '',
      },
      workspace_role: role,
      role,
      workspaces,
      revoked_fallback: revokedFallback,
      developer_view: developerView ? { workspace_name: developerView.workspaceName } : null,
    });

    if (!developerView && (!cookieId || !hasCurrentHostCookie || revokedFallback)) {
      setWorkspaceCookie(res, workspace.id);
    }

    return res;
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'workspace:context', action: 'handler_error', fallbackMessage: 'Failed to resolve workspace context', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;
    const targetWorkspaceId =
      typeof body.workspace_id === 'string' ? body.workspace_id.trim() : '';
    if (!targetWorkspaceId) {
      return NextResponse.json(
        { success: false, error: 'workspace_id is required' },
        { status: 400 }
      );
    }

    const fakeHeaders = new Headers(request.headers);
    fakeHeaders.set('x-workspace-id', targetWorkspaceId);
    const scopedReq = new Request(request.url, { headers: fakeHeaders });

    const workspace = await getActiveWorkspace(supabase, user, scopedReq);
    const [role, workspaces] = await Promise.all([
      getWorkspaceRole(supabase, workspace, user.id),
      listUserWorkspaces(user.id),
    ]);

    const res = NextResponse.json({
      success: true,
      workspace: {
        id: workspace.id,
        name: workspace.name,
        owner_id: workspace.owner_id,
        physical_address: workspace.physical_address || '',
      },
      workspace_role: role,
      role,
      workspaces,
    });

    setWorkspaceCookie(res, workspace.id);

    return res;
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'workspace:context', action: 'handler_error', fallbackMessage: 'Failed to switch workspace', request });
  }
}
