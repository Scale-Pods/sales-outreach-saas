import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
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

    const workspace = await getActiveWorkspace(supabase, user, request);
    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;

    const statusMap: Record<string, string> = {
      approved: 'approved',
      edited: 'edited',
      discarded: 'discarded',
      rejected: 'discarded',
    };
    const updateData: Record<string, any> = {};

    if (body.status && statusMap[body.status]) {
      updateData.status = statusMap[body.status];
    }
    const newBody = body.suggested_body ?? body.edited_body_text;
    if (newBody !== undefined) {
      updateData.suggested_body = newBody;
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json(
        { success: false, error: 'No valid update fields provided' },
        { status: 400 }
      );
    }

    // `auto_sent` is set only by the server after a real send, and a sent draft can't be changed.
    const { data: updated, error } = await supabase
      .from('ai_reply_drafts')
      .update(updateData)
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .neq('status', 'auto_sent')
      .select('*')
      .maybeSingle();

    if (error || !updated) {
      return NextResponse.json(
        { success: false, error: 'Draft not found or can no longer be changed' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      draft: updated,
    });
  } catch (error: any) {
    const wsResponse = handleWorkspaceError(error);
    if (wsResponse) return wsResponse;
    console.error('PATCH /api/ai/drafts/[id] error:', error);
    return safeApiError(error, { service: 'ai:drafts:[id]', action: 'handler_error', fallbackMessage: 'Failed to update draft', request });
  }
}
