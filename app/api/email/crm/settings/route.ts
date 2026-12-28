import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, getWorkspaceRole, handleWorkspaceError, requireWorkspaceRole } from '@/lib/email/workspace';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import { recordWorkspaceAuditLog } from '@/lib/email/workspace-audit';
import { crmSettings } from '@/lib/crm/auto-deal';
import { CRM_SCRIPT } from '@/lib/crm/shared';
import { clientStore } from '@/lib/outreach/store';

export const dynamic = 'force-dynamic';

/** GET /api/email/crm/settings: whether an interested reply opens a deal, and who may change it. */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
    if (featureGate) return featureGate;
    const role = await getWorkspaceRole(supabase, workspace, user.id);
    const settings = await crmSettings(clientStore(createAdminClient()), workspace.id);
    return NextResponse.json({
      success: true,
      auto_deals: settings.autoDeals,
      available: settings.ready,
      can_edit: settings.ready && (role === 'owner' || role === 'admin'),
    });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:settings', action: 'get', fallbackMessage: 'Failed to load CRM settings', request });
  }
}

/** PUT { auto_deals: boolean }: owners and admins only. */
export async function PUT(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'sales_crm');
    if (featureGate) return featureGate;
    const guard = await requireWorkspaceRole(supabase, workspace, user.id, ['owner', 'admin'], 'Changing CRM settings');
    if (!guard.authorized) return guard.response;

    const parsedBody = await readBoundedJson<Record<string, unknown>>(request, { input: {} });
    if (!parsedBody.ok) return parsedBody.response;
    const on = parsedBody.data.auto_deals;
    if (typeof on !== 'boolean') {
      return NextResponse.json({ success: false, error: 'Send auto_deals as true or false.' }, { status: 400 });
    }

    const admin = createAdminClient();
    if (!(await crmSettings(clientStore(admin), workspace.id)).ready) {
      return NextResponse.json({ success: false, error: `To change this, run ${CRM_SCRIPT} in Supabase first.` }, { status: 503 });
    }
    const { error } = await admin.from('workspaces').update({ crm_auto_deals: on }).eq('id', workspace.id);
    if (error) {
      return safeApiError(error, { service: 'crm:settings', action: 'save', fallbackMessage: 'Failed to save the setting', request });
    }
    void recordWorkspaceAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      userName: user.email || null,
      activityType: 'crm.auto_deals_updated',
      request,
      details: { auto_deals: on },
    });
    return NextResponse.json({ success: true, auto_deals: on });
  } catch (err) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'crm:settings', action: 'save', fallbackMessage: 'Failed to save the setting', request });
  }
}
