import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

const VALID_TRIGGER_TYPES = new Set(['crm_status', 'keyword', 'ooo_resume', 'click']);
const VALID_STATUSES = new Set(['draft', 'active', 'paused']);

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);

    const { data, error } = await supabase
      .from('campaign_subsequences')
      .select('*')
      .eq('workspace_id', workspace.id)
      .eq('parent_campaign_id', params.id)
      .order('created_at', { ascending: false });

    if (error) {
      return safeApiError(error, { service: 'campaigns:[id]:subsequences', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({
      success: true,
      subsequences: data || [],
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'campaigns:[id]:subsequences', action: 'handler_error', fallbackMessage: 'Failed to fetch subsequences', request });
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json();
    const badInput = inputError(body, { names: { name: 'Follow-up name' } });
    if (badInput) return badInput;

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const triggerType = typeof body.trigger_type === 'string' ? body.trigger_type.trim() : '';
    const subStatus = typeof body.status === 'string' && VALID_STATUSES.has(body.status) ? body.status : 'active';
    const mailBody = typeof body.body === 'string' ? body.body.trim() : '';

    if (!name || !mailBody || !VALID_TRIGGER_TYPES.has(triggerType)) {
      return NextResponse.json(
        { success: false, error: 'Name, valid trigger_type, and email body are required.' },
        { status: 400 }
      );
    }

    const { data: campaign } = await supabase
      .from('campaigns')
      .select('id')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .single();

    if (!campaign) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }

    const crmStatuses = Array.isArray(body.trigger_crm_statuses)
      ? body.trigger_crm_statuses.map((s: any) => String(s).trim()).filter(Boolean)
      : [];
    const keywords = Array.isArray(body.trigger_keywords)
      ? body.trigger_keywords.map((s: any) => String(s).trim()).filter(Boolean)
      : typeof body.trigger_keywords === 'string'
      ? body.trigger_keywords
          .split(';')
          .map((s: string) => s.trim())
          .filter(Boolean)
      : [];

    const { data: created, error: insErr } = await supabase
      .from('campaign_subsequences')
      .insert({
        workspace_id: workspace.id,
        parent_campaign_id: params.id,
        name,
        status: subStatus,
        trigger_type: triggerType,
        trigger_crm_statuses: crmStatuses,
        trigger_keywords: keywords,
        delay_days: Math.max(0, parseInt(String(body.delay_days ?? 0), 10) || 0),
        delay_hours: Math.max(0, parseInt(String(body.delay_hours ?? 0), 10) || 0),
        delay_minutes: Math.max(0, parseInt(String(body.delay_minutes ?? 0), 10) || 0),
        subject: typeof body.subject === 'string' && body.subject.trim() ? body.subject.trim() : null,
        body: mailBody,
      })
      .select('*')
      .single();

    if (insErr || !created) {
      return safeApiError(insErr, { service: 'campaigns:[id]:subsequences', action: 'handler_error', fallbackMessage: 'Failed to create subsequence', request });
    }

    return NextResponse.json({ success: true, subsequence: created }, { status: 201 });
  } catch (err: any) {
    return safeApiError(err, { service: 'campaigns:[id]:subsequences', action: 'handler_error', fallbackMessage: 'Failed to create subsequence', request });
  }
}
