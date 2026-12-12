import { NextRequest, NextResponse } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import crypto from 'crypto';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { extractRequestNetworkInfo } from '@/lib/email/audit-log';
import { enforceRateLimit } from '@/lib/email/rate-limit';
import { sendMail } from '@/lib/platform/mailer';
import { COMPANY } from '@/lib/legal/company';

export const dynamic = 'force-dynamic';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_TYPES = new Set(['opt_out', 'data_deletion', 'data_access']);

export async function POST(request: NextRequest) {
  try {
    const rateLimited = enforceRateLimit({
      namespace: 'privacy_request',
      limit: 8,
      windowMs: 60_000,
      request,
    });
    if (rateLimited) return rateLimited;

    const { ipAddress } = extractRequestNetworkInfo(request);
    const ipHash = crypto
      .createHash('sha256')
      .update(ipAddress || 'unknown')
      .digest('hex');

    const body = await request.json().catch(() => ({}));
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
            updated_at: nowIso,
          })
          .in('lead_id', leadIds)
          .in('status', ['pending', 'queued', 'sent']);

        await admin.from('global_blocklist').upsert(
          workspaceIds.map((wsId) => ({
            workspace_id: wsId,
            value: rawEmail,
            type: 'email',
            reason: requestType === 'data_deletion' ? 'privacy_deletion' : 'unsubscribed',
          })),
          { onConflict: 'workspace_id,value' }
        );
      }
    }

    // deletion and access need a person: verify the requester, then act within 30 days (/legal/data-deletion)
    if (requestType !== 'opt_out') {
      const safe = rawEmail.replace(/[&<>"']/g, (c: string) => `&#${c.charCodeAt(0)};`);
      const sent = await sendMail({
        to: process.env.SUPPORT_EMAIL || COMPANY.email,
        subject: `Privacy request to action: ${requestType}`,
        html: `<p>${requestType} request from <b>${safe}</b>.</p><p>Reference ${requestId}, received ${nowIso}. Verify the requester, then complete it within 30 days.</p>`,
      });
      if (!sent) console.error('[privacy/request] team not emailed, request is pending:', requestId);
    }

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
