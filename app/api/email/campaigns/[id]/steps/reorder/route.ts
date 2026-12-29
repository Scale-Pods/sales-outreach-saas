import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { reorderStepContent } from '@/lib/email/step-reorder';

export const dynamic = 'force-dynamic';

/**
 * Re-orders the emails of a sequence. Only while the campaign isn't running and nothing has been sent,
 * so no lead can get the same email twice.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const workspace = await getActiveWorkspace(supabase, user);
    const body = await request.json().catch(() => ({}));

    const { data: campaign } = await supabase
      .from('campaigns')
      .select('id, status')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .single();
    if (!campaign) {
      return NextResponse.json({ success: false, error: 'Campaign not found' }, { status: 404 });
    }
    if (campaign.status === 'active') {
      return NextResponse.json({ success: false, error: 'Pause the campaign to re-order its emails.' }, { status: 409 });
    }

    const { data: sent, error: sentErr } = await supabase
      .from('campaign_leads')
      .select('id')
      .eq('campaign_id', params.id)
      .eq('workspace_id', workspace.id)
      .or('sent_at.not.is.null,current_step_order.gt.1')
      .limit(1);
    if (sentErr) throw new Error(sentErr.message);
    if (sent && sent.length > 0) {
      return NextResponse.json(
        { success: false, error: "Emails can't be re-ordered once some have been sent." },
        { status: 409 }
      );
    }

    const { data: steps, error: stepsErr } = await supabase
      .from('campaign_steps')
      .select('*')
      .eq('campaign_id', params.id)
      .eq('workspace_id', workspace.id)
      .order('step_order', { ascending: true });
    if (stepsErr) throw new Error(stepsErr.message);

    const next = reorderStepContent(steps || [], (body as { order?: unknown }).order);
    if (!next) {
      return NextResponse.json(
        { success: false, error: 'The sequence changed. Refresh the page and try again.' },
        { status: 409 }
      );
    }

    // one statement for every step, so a failure can't leave an email copied over another
    const updatedAt = new Date().toISOString();
    const { error: saveErr } = await supabase
      .from('campaign_steps')
      .upsert(next.map((s) => ({ ...s, updated_at: updatedAt })), { onConflict: 'id' });
    if (saveErr) throw new Error(saveErr.message);

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return safeApiError(err, {
      service: 'campaigns:[id]:steps:reorder',
      action: 'handler_error',
      fallbackMessage: 'Failed to re-order the sequence',
      request,
    });
  }
}
