import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, getWorkspaceRole, handleWorkspaceError, requireWorkspaceRole } from '@/lib/email/workspace';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';
import {
  EDITABLE_WIN_STAGES,
  STAGE_LABELS,
  STAGE_WIN_PROBABILITY,
  resolveWinChances,
  validateWinChancePercents,
  winChancePercents,
} from '@/lib/email/crm-pipeline';
import { loadWinChances, saveWinChances } from '@/lib/email/crm-win-chances';

export const dynamic = 'force-dynamic';

function payload(chances: ReturnType<typeof resolveWinChances>, custom: boolean, available: boolean, canEdit: boolean) {
  return {
    success: true,
    stages: EDITABLE_WIN_STAGES.map((s) => ({ stage: s, label: STAGE_LABELS[s] })),
    win_chances: winChancePercents(chances),
    defaults: winChancePercents(STAGE_WIN_PROBABILITY),
    custom,
    available,
    can_edit: canEdit && available,
  };
}

/** GET /api/email/crm/win-chances: the workspace's win chance per open stage. */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
    if (featureGate) return featureGate;
    const role = await getWorkspaceRole(supabase, workspace, user.id);
    const current = await loadWinChances(createAdminClient(), workspace.id);
    return NextResponse.json(payload(current.chances, current.custom, current.available, role === 'owner' || role === 'admin'));
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:win_chances', action: 'get', fallbackMessage: 'Failed to load win chances', request });
  }
}

/**
 * PUT /api/email/crm/win-chances { win_chances: { lead: 10, ... } } or { reset: true }.
 * Owners and admins only.
 */
export async function PUT(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
    if (featureGate) return featureGate;
    const access = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Changing win chances');
    if (!access.authorized) return access.response;

    const body = await readBoundedJson<Record<string, any>>(request, { input: {}, maxBytes: 4 * 1024 });
    if (!body.ok) return body.response;
    let percents: ReturnType<typeof winChancePercents> | null = null;
    if (body.data?.reset !== true) {
      const checked = validateWinChancePercents(body.data?.win_chances);
      if (!checked.ok) return NextResponse.json({ success: false, error: checked.error }, { status: 400 });
      percents = checked.value;
    }

    const admin = createAdminClient();
    const saved = await saveWinChances(admin, workspace.id, percents);
    if (!saved.ok) {
      if (saved.missingColumn) {
        return NextResponse.json(
          { success: false, error: 'Editing win chances needs a database update first.' },
          { status: 409 }
        );
      }
      throw saved.error;
    }
    const current = await loadWinChances(admin, workspace.id);
    void recordWorkspaceAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      userName: user.email || null,
      activityType: 'crm.win_chances_updated',
      request,
      details: { win_chances: winChancePercents(current.chances), reset: percents === null },
    });
    return NextResponse.json(payload(current.chances, current.custom, current.available, true));
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:win_chances', action: 'put', fallbackMessage: 'Failed to save win chances', request });
  }
}
