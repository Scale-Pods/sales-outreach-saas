import { NextRequest, NextResponse } from 'next/server';
import { readBoundedJson, safeApiError } from '@/lib/email/security';
import crypto from 'crypto';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { extractRequestNetworkInfo } from '@/lib/email/audit-log';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { sendMail } from '@/lib/platform/mailer';
import { SUPPORT_TICKET_EMAILS } from '@/lib/platform/recipients';

export const dynamic = 'force-dynamic';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_TYPES = new Set(['opt_out', 'data_deletion', 'data_access']);

export async function POST(request: NextRequest) {
  try {
    // Public form: limits are stored in the database so they hold across server instances.
    const perMinute = await enforcePersistentRateLimit({
      namespace: 'privacy_request',
      limit: 8,
      windowMs: 60_000,
      request,
    });
    if (perMinute) return perMinute;
    const perDay = await enforcePersistentRateLimit({
      namespace: 'privacy_request_day',
      limit: 40,
      windowMs: 86_400_000,
      request,
    });
    if (perDay) return perDay;

    const { ipAddress } = extractRequestNetworkInfo(request);
    const ipHash = crypto
      .createHash('sha256')
      .update(ipAddress || 'unknown')
      .digest('hex');

    const parsed = await readBoundedJson(request, { input: {}, maxBytes: 4 * 1024 });
    if (!parsed.ok) return parsed.response;
    const body: Record<string, any> = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
    const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const requestType = typeof body.request_type === 'string' ? body.request_type.trim() : 'opt_out';

    if (!rawEmail || !EMAIL_REGEX.test(rawEmail)) {
      return NextResponse.json(
        { success: false, error: 'Please provide a valid email address.' },
        { status: 400 }
      );
    }

    if (!VALID_TYPES.has(requestType)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request_type. Expected opt_out, data_deletion, or data_access.' },
        { status: 400 }
      );
    }

    // Deletion and access requests email the team, so one address can file a few a day at most.
    // Opt-outs are never limited per address: they only stop outreach, and a stranger must not
    // be able to use up someone's quota and block their own opt-out.
    if (requestType !== 'opt_out') {
      const perAddress = await enforcePersistentRateLimit({
        namespace: `privacy_request_email_${requestType}`,
        limit: 3,
        windowMs: 86_400_000,
        userId: crypto.createHash('sha256').update(rawEmail).digest('hex').slice(0, 32),
      });
      if (perAddress) return perAddress;
    }

    const admin = createAdminClient();
    const requestId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    const { error: insertErr } = await admin.from('privacy_requests').insert({
      id: requestId,
      email: rawEmail,
      request_type: requestType,
      status: requestType === 'opt_out' ? 'processed' : 'pending',
      ip_hash: ipHash,
    });

    if (insertErr) {
      console.error('[privacy/request] Failed to insert privacy_requests:', insertErr);
      return NextResponse.json(
        { success: false, error: 'Unable to record privacy request right now.' },
        { status: 500 }
      );
    }

    // Immediately suppress active outreach across any matching workspaces without
    // exposing whether the email existed in any workspace.
    let blockFailure: string | null = null;
    if (requestType === 'opt_out' || requestType === 'data_deletion') {
      const { data: matchingLeads } = await admin
        .from('leads')
        .select('id, workspace_id')
        .eq('email', rawEmail);

      if (matchingLeads && matchingLeads.length > 0) {
        const leadIds = matchingLeads.map((l) => l.id);
        const workspaceIds = Array.from(new Set(matchingLeads.map((l) => l.workspace_id)));

        await admin
          .from('campaign_leads')
          .update({
            status: 'unsubscribed',
            unsubscribed_at: nowIso,
            next_send_at: null,
            dispatch_lock_until: null,
            updated_at: nowIso,
          })
          .in('lead_id', leadIds)
          .in('status', ['pending', 'queued', 'sent']);

        // The database only accepts a fixed list of reasons. The request itself is kept in
        // privacy_requests, so a deletion request is stored here as an ordinary opt-out.
        const { error: blockErr } = await admin.from('global_blocklist').upsert(
          workspaceIds.map((wsId) => ({
            workspace_id: wsId,
            value: rawEmail,
            type: 'email',
            reason: 'unsubscribed',
            resubscribed_at: null,
          })),
          { onConflict: 'workspace_id,value' }
        );
        if (blockErr) blockFailure = blockErr.message || 'unknown error';
      }
    }

    // deletion and access need a person: verify the requester, then act within 30 days (/legal/data-deletion)
    if (requestType !== 'opt_out') {
      const safe = rawEmail.replace(/[&<>"']/g, (c: string) => `&#${c.charCodeAt(0)};`);
      const sent = await sendMail({
        to: SUPPORT_TICKET_EMAILS,
        subject: `Privacy request to action: ${requestType}`,
        html: `<p>${requestType} request from <b>${safe}</b>.</p><p>Reference ${requestId}, received ${nowIso}. Verify the requester, then complete it within 30 days.</p>`,
      });
      if (!sent) console.error('[privacy/request] team not emailed, request is pending:', requestId);
    }

    // Never say that outreach has stopped when the block could not be saved.
    if (blockFailure) throw new Error(`Could not block the address: ${blockFailure}`);

    return NextResponse.json({
      success: true,
      requestId,
      requestType,
      status: requestType === 'opt_out' ? 'processed' : 'received',
      timestamp: nowIso,
      message:
        requestType === 'opt_out'
          ? 'If this address appears in any ScalePods workspace, email outreach to it has been stopped.'
          : requestType === 'data_deletion'
            ? 'Request received. Email outreach to this address is stopped now; we will verify it is you and complete the deletion within 30 days.'
            : 'Request received. We will verify it is you and reply within 30 days.',
    });
  } catch (err: any) {
    console.error('[privacy/request] Error:', err);
    return safeApiError(err, { service: 'privacy:request', action: 'handler_error', fallbackMessage: 'Failed to process privacy request', request });
  }
}
