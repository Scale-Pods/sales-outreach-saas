import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

export async function PATCH(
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
    const json = await request.json();
    const badInput = inputError(json);
    if (badInput) return badInput;
    const { daily_send_limit, is_active_for_sending, is_active } = json;

    const updatePayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    if (daily_send_limit !== undefined) {
      updatePayload.daily_send_limit = Math.max(1, Math.min(2000, parseInt(String(daily_send_limit), 10) || 30));
    }
    if (is_active !== undefined) {
      updatePayload.is_active = Boolean(is_active);
    } else if (is_active_for_sending !== undefined) {
      updatePayload.is_active = Boolean(is_active_for_sending);
    }

    const { data: updated, error } = await supabase
      .from('email_accounts')
      .update(updatePayload)
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .select('id, workspace_id, email, display_name, provider, status, connection_status, is_active, daily_send_limit, emails_sent_today')
      .single();

    if (error || !updated) {
      return NextResponse.json(
        { success: false, error: 'Account not found' },
        { status: error?.code === 'PGRST116' ? 404 : 500 }
      );
    }

    return NextResponse.json({
      success: true,
      account: updated,
      message: 'Account sending limits updated successfully',
    });
  } catch (err: any) {
    return safeApiError(err, { service: 'email-accounts:[id]:limits', action: 'handler_error', fallbackMessage: 'Failed to update limits', request });
  }
}
