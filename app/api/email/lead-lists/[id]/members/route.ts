import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { inputError } from '@/lib/validation/input';

export const dynamic = 'force-dynamic';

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

    const workspace = await getActiveWorkspace(supabase, user, request);
    const { data: list } = await supabase
      .from('lead_lists')
      .select('id')
      .eq('id', params.id)
      .eq('workspace_id', workspace.id)
      .single();

    if (!list) {
      return NextResponse.json({ success: false, error: 'Lead list not found' }, { status: 404 });
    }

    const body = await request.json();
    const badInput = inputError(body);
    if (badInput) return badInput;
    const requestedIds: string[] = Array.isArray(body.leadIds)
      ? Array.from(new Set<string>(body.leadIds.map((x: any) => String(x)).filter(Boolean)))
      : [];

    if (requestedIds.length === 0) {
      return NextResponse.json({ success: false, error: 'leadIds array is required' }, { status: 400 });
    }
    if (requestedIds.length > 5000) {
      return NextResponse.json(
        { success: false, error: 'Add at most 5,000 leads per request.' },
        { status: 400 }
      );
    }

    // Only add leads that belong to this workspace.
    const leadIds: string[] = [];
    for (let i = 0; i < requestedIds.length; i += 500) {
      const chunk = requestedIds.slice(i, i + 500);
      const { data: owned, error: ownErr } = await supabase
        .from('leads')
        .select('id')
        .eq('workspace_id', workspace.id)
        .in('id', chunk);
      if (ownErr) {
        return safeApiError(ownErr, { service: 'lead-lists:[id]:members', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }
      for (const row of owned || []) leadIds.push(String(row.id));
    }

    if (leadIds.length === 0) {
      return NextResponse.json({ success: false, error: 'None of these leads are in this workspace.' }, { status: 400 });
    }

    const { error } = await supabase.from('lead_list_members').upsert(
      leadIds.map((lead_id: string) => ({ list_id: params.id, lead_id })),
      { onConflict: 'list_id,lead_id', ignoreDuplicates: true }
    );

    if (error) {
      return safeApiError(error, { service: 'lead-lists:[id]:members', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({ success: true, added: leadIds.length });
  } catch (err: any) {
    const wsResponse = handleWorkspaceError(err);
    if (wsResponse) return wsResponse;
    return safeApiError(err, { service: 'lead-lists:[id]:members', action: 'handler_error', fallbackMessage: 'Failed to add leads to list', request });
  }
}
