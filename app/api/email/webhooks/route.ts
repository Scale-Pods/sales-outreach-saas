import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import {
  getActiveWorkspace,
  handleWorkspaceError,
  requireWorkspaceRole,
} from '@/lib/email/workspace';
import { validateWebhookUrl } from '@/lib/email/ssrf';
import { requirePlanFeature } from '@/lib/email/billing/quotas';
import {readBoundedJson, safeApiError } from '@/lib/email/security';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'webhooks_api');
    if (featureGate) return featureGate;

    const guard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin'],
      'Viewing workspace webhooks'
    );
    if (!guard.authorized) return guard.response;

    const { data: webhooks, error } = await createAdminClient()
      .from('webhooks')
      .select('*')
      .eq('workspace_id', workspace.id)
      .order('created_at', { ascending: false });

    if (error) {
      return safeApiError(error, { service: 'webhooks', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json({
      success: true,
      webhooks: webhooks || [],
      count: webhooks?.length || 0,
    });
  } catch (error: any) {
    const wsErr = handleWorkspaceError(error);
    if (wsErr) return wsErr;
    console.error('GET /api/webhooks error:', error);
    return safeApiError(error, { service: 'webhooks', action: 'handler_error', fallbackMessage: 'Failed to fetch webhooks', request });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'webhooks_api');
    if (featureGate) return featureGate;

    const guard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin'],
      'Creating webhooks'
    );
    if (!guard.authorized) return guard.response;
    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: { names: { name: 'Webhook name' } } });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    if (!body.url) {
      return NextResponse.json(
        { success: false, error: 'Webhook destination url is required' },
        { status: 400 }
      );
    }

    const name = body.name?.trim() || 'Webhook Endpoint';

    // SSRF Validation Gate (rejects loopback, private IPs, cloud metadata)
    const allowLocal =
      request.headers.get('x-allow-local-test') === 'true' &&
      process.env.NODE_ENV !== 'production';

    const ssrfCheck = await validateWebhookUrl(body.url, { allowLocal });
    if (!ssrfCheck.safe) {
      return NextResponse.json(
        {
          success: false,
          error: ssrfCheck.error || 'Webhook destination URL is blocked by SSRF policy',
        },
        { status: 400 }
      );
    }

    const events = Array.isArray(body.events) && body.events.length > 0
      ? body.events
      : ['email.replied', 'lead.status_changed', 'email.bounced', 'email.unsubscribed'];

    const secret = body.secret || crypto.randomBytes(24).toString('hex');

    const { data: webhook, error: insErr } = await createAdminClient()
      .from('webhooks')
      .insert({
        workspace_id: workspace.id,
        name,
        url: body.url.trim(),
        secret,
        events,
        is_active: body.is_active !== false,
      })
      .select('*')
      .single();

    if (insErr) {
      return safeApiError(insErr, { service: 'webhooks', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    return NextResponse.json(
      {
        success: true,
        webhook,
      },
      { status: 201 }
    );
  } catch (error: any) {
    const wsErr = handleWorkspaceError(error);
    if (wsErr) return wsErr;
    console.error('POST /api/webhooks error:', error);
    return safeApiError(error, { service: 'webhooks', action: 'handler_error', fallbackMessage: 'Failed to create webhook', request });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'webhooks_api');
    if (featureGate) return featureGate;

    const guard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin'],
      'Deleting webhooks'
    );
    if (!guard.authorized) return guard.response;
    const id = request.nextUrl.searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: 'Webhook ID is required' }, { status: 400 });
    }

    const { data: deletedRows, error: delErr } = await createAdminClient()
      .from('webhooks')
      .delete()
      .eq('id', id)
      .eq('workspace_id', workspace.id)
      .select('id');

    if (delErr) {
      return safeApiError(delErr, { service: 'webhooks', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!deletedRows || deletedRows.length === 0) {
      return NextResponse.json({ success: false, error: 'Webhook not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: 'Webhook deleted' });
  } catch (error: any) {
    const wsErr = handleWorkspaceError(error);
    if (wsErr) return wsErr;
    console.error('DELETE /api/webhooks error:', error);
    return safeApiError(error, { service: 'webhooks', action: 'handler_error', fallbackMessage: 'Failed to delete webhook', request });
  }
}

/**
 * Turns a webhook on or off. Body: { id: string, is_active: boolean }.
 * Turning one back on is how a workspace resumes a webhook that was paused after repeated failures.
 */
export async function PATCH(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const featureGate = await requirePlanFeature(workspace.id, 'webhooks_api');
    if (featureGate) return featureGate;

    const guard = await requireWorkspaceRole(
      supabase,
      workspace,
      user.id,
      ['owner', 'admin'],
      'Changing webhooks'
    );
    if (!guard.authorized) return guard.response;
    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: { names: { name: 'Webhook name' } } });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;

    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
      return NextResponse.json({ success: false, error: 'Webhook ID is required' }, { status: 400 });
    }
    if (typeof body.is_active !== 'boolean') {
      return NextResponse.json({ success: false, error: 'is_active must be true or false' }, { status: 400 });
    }

    const { data: rows, error: updErr } = await createAdminClient()
      .from('webhooks')
      .update({ is_active: body.is_active })
      .eq('id', id)
      .eq('workspace_id', workspace.id)
      .select('*');

    if (updErr) {
      return safeApiError(updErr, { service: 'webhooks', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }
    if (!rows || rows.length === 0) {
      return NextResponse.json({ success: false, error: 'Webhook not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, webhook: rows[0] });
  } catch (error: any) {
    const wsErr = handleWorkspaceError(error);
    if (wsErr) return wsErr;
    console.error('PATCH /api/webhooks error:', error);
    return safeApiError(error, { service: 'webhooks', action: 'handler_error', fallbackMessage: 'Failed to update webhook', request });
  }
}
