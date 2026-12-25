import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { escapeLikePattern } from '@/lib/email/postgrest-filter';
import { fetchAllRows } from '@/lib/email/chunked-supabase';
import { getSessionUser } from '@/lib/email/supabase/server';
import {
  getActiveWorkspace,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { recordAuditLog } from '@/lib/email/audit-log';
import { recordWorkspaceResubscribe } from '@/lib/email/suppression';
import { inputError } from '@/lib/validation/input';
import { MAX } from '@/lib/validation/limits';

export const dynamic = 'force-dynamic';

function isMissing047Col(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === '42703' || msg.includes('resubscribed_at') || msg.includes('source');
}

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search')?.toLowerCase().trim().slice(0, MAX.search);
    const type = searchParams.get('type');

    const buildQuery = () => {
      let query = supabase
        .from('global_blocklist')
        .select('id, workspace_id, value, type, reason, source, lead_id, campaign_id, unsubscribed_at, resubscribed_at, created_at, campaigns(name)')
        .eq('workspace_id', workspace.id)
        .is('resubscribed_at', null)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
      if (type && type !== 'all') query = query.eq('type', type);
      if (search) query = query.ilike('value', `%${escapeLikePattern(search)}%`);
      return query;
    };

    // Paged: a suppression list past 1,000 entries was silently cut off here.
    const firstRead = await fetchAllRows(buildQuery, { orderColumn: null, maxRows: 50_000 });
    let items: any[] | null = firstRead.rows;
    let sbErr: any = firstRead.error;
    if (sbErr && isMissing047Col(sbErr)) {
      let legacyQuery = supabase
        .from('global_blocklist')
        .select('*')
        .eq('workspace_id', workspace.id)
        .order('created_at', { ascending: false });
      if (type && type !== 'all') legacyQuery = legacyQuery.eq('type', type);
      if (search) legacyQuery = legacyQuery.ilike('value', `%${escapeLikePattern(search)}%`);
      const legacyRes = await legacyQuery;
      items = legacyRes.data as any;
      sbErr = legacyRes.error;
    }

    if (sbErr) {
      return safeApiError(sbErr, {
        service: 'blocklist',
        action: 'db_or_internal_error',
        fallbackMessage: 'Request failed. Please try again.',
        request,
      });
    }

    return NextResponse.json({
      success: true,
      items: (items || []).map((i: any) => ({
        id: i.id,
        workspace_id: i.workspace_id,
        value: i.value,
        type: i.type,
        reason: i.reason,
        source:
          i.source ||
          (i.reason === 'one_click_unsubscribe'
            ? 'one_click_header'
            : i.reason === 'unsubscribed'
            ? 'body_link'
            : 'manual'),
        campaign_id: i.campaign_id || null,
        campaign_name: (i.campaigns as any)?.name || null,
        unsubscribed_at: i.unsubscribed_at || i.created_at,
        resubscribed_at: i.resubscribed_at || null,
        created_at: new Date(i.created_at).getTime(),
      })),
      count: (items || []).length,
      truncated: firstRead.truncated,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'blocklist',
      action: 'handler_error',
      fallbackMessage: 'Failed to get blocklist',
      request,
    });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const json = await request.json();
    const badInput = inputError(json);
    if (badInput) return badInput;
    const { value, type, reason, source } = json;

    if (!value || typeof value !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Value is required and must be a string' },
        { status: 400 }
      );
    }

    const cleanValue = value.trim().toLowerCase().replace(/^@/, '');
    const detectedType = type || (cleanValue.includes('@') ? 'email' : 'domain');
    const cleanReason = reason || 'manual';
    const cleanSource =
      source ||
      (cleanReason === 'one_click_unsubscribe'
        ? 'one_click_header'
        : cleanReason === 'unsubscribed'
        ? 'body_link'
        : 'manual');
    const nowIso = new Date().toISOString();

    let { data: item, error: insErr } = await supabase
      .from('global_blocklist')
      .upsert(
        {
          workspace_id: workspace.id,
          value: cleanValue,
          type: detectedType,
          reason: cleanReason,
          source: cleanSource,
          unsubscribed_at: nowIso,
          resubscribed_at: null,
        },
        { onConflict: 'workspace_id,value' }
      )
      .select('*')
      .single();

    if (insErr && isMissing047Col(insErr)) {
      const legacyIns = await supabase
        .from('global_blocklist')
        .upsert(
          {
            workspace_id: workspace.id,
            value: cleanValue,
            type: detectedType,
            reason: cleanReason,
          },
          { onConflict: 'workspace_id,value' }
        )
        .select('*')
        .single();
      item = legacyIns.data;
      insErr = legacyIns.error;
    }

    if (insErr || !item) {
      return safeApiError(insErr, {
        service: 'blocklist',
        action: 'handler_error',
        fallbackMessage: 'Failed to add item to blocklist',
        request,
      });
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'blocklist.added',
      resourceType: 'blocklist',
      resourceId: item.id,
      request,
      metadata: { value: item.value, type: item.type, reason: item.reason, source: cleanSource },
    });

    return NextResponse.json({
      success: true,
      item: {
        ...item,
        source: (item as any).source || cleanSource,
        unsubscribed_at: (item as any).unsubscribed_at || item.created_at,
        created_at: new Date(item.created_at).getTime(),
      },
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'blocklist',
      action: 'handler_error',
      fallbackMessage: 'Failed to add to blocklist',
      request,
    });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const id = request.nextUrl.searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: 'Item ID is required' }, { status: 400 });
    }

    const guard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin'],
      'Deleting global blocklist entries'
    );
    if (!guard.authorized) return guard.response;

    const { data: existing, error: fetchErr } = await supabase
      .from('global_blocklist')
      .select('id, value, type')
      .eq('id', id)
      .eq('workspace_id', workspace.id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json({ success: false, error: 'Blocklist entry not found' }, { status: 404 });
    }

    if (existing.type === 'email') {
      const cleared = await recordWorkspaceResubscribe(supabase, {
        workspaceId: workspace.id,
        email: existing.value,
      });
      if (!cleared.cleared) {
        // Addresses added by hand, by a hard bounce or by a reply are not "unsubscribe" records,
        // so the call above leaves them. An owner or admin removing one here means it: before,
        // the page said "cleared" and the address stayed blocked.
        const { data: lifted, error: liftErr } = await supabase
          .from('global_blocklist')
          .update({ resubscribed_at: new Date().toISOString() })
          .eq('id', id)
          .eq('workspace_id', workspace.id)
          .select('id');
        if (liftErr || !lifted || lifted.length === 0) {
          return safeApiError(liftErr, {
            service: 'blocklist',
            action: 'db_or_internal_error',
            fallbackMessage: 'Could not remove this address from the blocklist. Please try again.',
            request,
          });
        }
      }
    } else {
      const { error: delErr } = await supabase
        .from('global_blocklist')
        .delete()
        .eq('id', id)
        .eq('workspace_id', workspace.id);

      if (delErr) {
        return safeApiError(delErr, {
          service: 'blocklist',
          action: 'db_or_internal_error',
          fallbackMessage: 'Request failed. Please try again.',
          request,
        });
      }
    }

    await recordAuditLog({
      workspaceId: workspace.id,
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'blocklist.removed',
      resourceType: 'blocklist',
      resourceId: id,
      request,
      metadata: { value: existing.value, type: existing.type },
    });

    return NextResponse.json({ success: true, message: 'Suppression cleared' });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, {
      service: 'blocklist',
      action: 'handler_error',
      fallbackMessage: 'Failed to remove from blocklist',
      request,
    });
  }
}
