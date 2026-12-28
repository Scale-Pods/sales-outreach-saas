import { NextRequest, NextResponse, after } from 'next/server';
import { safeApiError } from '@/lib/email/security';
import { getSessionUser } from '@/lib/email/supabase/server';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { getActiveWorkspace, handleWorkspaceError } from '@/lib/email/workspace';
import { assignUniboxThread } from '@/lib/email/supabase-unibox';
import { dispatchWebhookEvent } from '@/lib/email/supabase-webhooks';
import { evaluateAndEnrollSubsequences } from '@/lib/email/subsequences';
import { enforceCampaignAutoSuppression } from '@/lib/email/reply-suppression';
import { inputError } from '@/lib/validation/input';

import { dealFromReply, isReplyStage } from '@/lib/crm/auto-deal';
import { clientStore } from '@/lib/outreach/store';

export const dynamic = 'force-dynamic';

const VALID_CRM_STATUSES = [
  'lead',
  'interested',
  'meeting_booked',
  'meeting_completed',
  'won',
  'out_of_office',
  'wrong_person',
  'not_interested',
  'unsubscribe',
  'lost',
];

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ threadKey: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    let threadKey = params.threadKey;
    try {
      threadKey = decodeURIComponent(params.threadKey);
    } catch {
      threadKey = params.threadKey;
    }

    const admin = createAdminClient();
    const [{ data: messages, error: msgErr }, { data: threadState }, { data: agentRunRow }] = await Promise.all([
      supabase
        .from('messages')
        .select(`
          id,
          thread_key,
          workspace_id,
          email_account_id,
          campaign_id,
          campaign_lead_id,
          lead_id,
          direction,
          from_email,
          to_email,
          subject,
          body_text,
          body_html,
          message_id,
          in_reply_to,
          is_read,
          received_at,
          created_at,
          sent_by_user_id,
          sent_by_name,
          detected_intent,
          ai_confidence,
          urgency_score,
          classifier_model,
          triaged_at,
          email_accounts (
            id,
            email,
            display_name,
            provider,
            connection_status,
            status
          ),
          leads (
            id,
            email,
            first_name,
            last_name,
            company
          ),
          campaigns (
            id,
            name,
            status
          ),
          campaign_leads (
            id,
            crm_status,
            crm_notes,
            status,
            assigned_account_id,
            assigned_to_user_id
          )
        `)
        .eq('workspace_id', workspace.id)
        .eq('thread_key', threadKey)
        .order('received_at', { ascending: true })
        .order('created_at', { ascending: true }),
      admin
        .from('unibox_thread_states')
        .select('crm_status, crm_notes, updated_at')
        .eq('workspace_id', workspace.id)
        .eq('thread_key', threadKey)
        .maybeSingle(),
      admin
        .from('ai_agent_runs')
        .select('id, outcome, summary, confidence, created_at')
        .eq('workspace_id', workspace.id)
        .eq('thread_key', threadKey)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (msgErr) {
      console.error('Error fetching thread messages:', msgErr);
      return safeApiError(msgErr, { service: 'unibox:threads:[threadKey]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
    }

    if (!messages || messages.length === 0) {
      return NextResponse.json({ success: false, error: 'Thread not found' }, { status: 404 });
    }

    // CC and file names of replies sent from here (migration 082). Read apart so the
    // conversation still opens on a database without those columns.
    const { data: copied } = await admin
      .from('messages')
      .select('id, cc_emails, attachment_names')
      .eq('workspace_id', workspace.id)
      .eq('thread_key', threadKey)
      .eq('direction', 'outbound');
    for (const row of copied || []) {
      const m: any = messages.find((x: any) => x.id === row.id);
      if (m) Object.assign(m, { cc_emails: row.cc_emails, attachment_names: row.attachment_names });
    }

    const latest = messages[messages.length - 1];
    const firstWithLead = messages.find((m) => m.leads);
    const lead = firstWithLead?.leads || latest.leads || {
      email: latest.direction === 'inbound' ? latest.from_email : latest.to_email,
      name: (latest.direction === 'inbound' ? latest.from_email : latest.to_email).split('@')[0],
    };
    const campaign = messages.find((m) => m.campaigns)?.campaigns || latest.campaigns || null;
    const account = latest.email_accounts || null;
    const campaignLead = messages.find((m) => m.campaign_leads)?.campaign_leads || latest.campaign_leads || null;

    const latestTriagedInbound =
      [...messages]
        .reverse()
        .find((m: any) => m.direction === 'inbound' && (m.triaged_at || m.detected_intent)) ||
      null;
    const latestTriage = latestTriagedInbound
      ? {
          messageId: latestTriagedInbound.id,
          detected_intent: latestTriagedInbound.detected_intent,
          ai_confidence:
            latestTriagedInbound.ai_confidence !== null &&
            latestTriagedInbound.ai_confidence !== undefined
              ? Number(latestTriagedInbound.ai_confidence)
              : null,
          urgency_score:
            latestTriagedInbound.urgency_score !== null &&
            latestTriagedInbound.urgency_score !== undefined
              ? Number(latestTriagedInbound.urgency_score)
              : null,
          classifier_model: latestTriagedInbound.classifier_model || null,
          triaged_at: latestTriagedInbound.triaged_at || null,
        }
      : null;

    const leadEmail = String((lead as any)?.email || '').trim().toLowerCase();
    const leadDomain = leadEmail.includes('@') ? leadEmail.split('@')[1] : '';
    const [, blocklistRes] = await Promise.all([
      // opening a conversation marks its replies as read
      admin
        .from('messages')
        .update({ is_read: true })
        .eq('workspace_id', workspace.id)
        .eq('thread_key', threadKey)
        .eq('direction', 'inbound')
        .eq('is_read', false),
      leadEmail
        ? admin
            .from('global_blocklist')
            .select('id, reason, source')
            .eq('workspace_id', workspace.id)
            .in('value', leadDomain ? [leadEmail, leadDomain] : [leadEmail])
            .is('resubscribed_at', null)
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    const isSuppressed =
      (campaignLead as any)?.status === 'unsubscribed' ||
      (campaignLead as any)?.crm_status === 'unsubscribe' ||
      Boolean(blocklistRes?.data);

    return NextResponse.json({
      success: true,
      threadKey,
      messages,
      latest_message_id: latest.id,
      lead,
      campaign,
      account,
      account_needs_reconnect: Boolean(
        (account as any)?.connection_status === 'needs_reconnect' ||
          (account as any)?.status === 'needs_reconnect'
      ),
      is_suppressed: isSuppressed,
      suppression_reason: blocklistRes?.data?.reason || ((campaignLead as any)?.status === 'unsubscribed' ? 'unsubscribed' : null),
      latest_agent_run: agentRunRow || null,
      campaign_lead: campaignLead,
      thread_state: threadState || null,
      crm_status: (campaignLead as any)?.crm_status || threadState?.crm_status || 'lead',
      crm_notes: (campaignLead as any)?.crm_notes ?? threadState?.crm_notes ?? null,
      latest_triage: latestTriage,
      is_active_campaign: (campaign as any)?.status === 'active',
      is_campaign_linked: Boolean(campaign || campaignLead),
      count: messages.length,
    });
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    console.error('GET /api/unibox/threads/[threadKey] error:', err);
    return safeApiError(err, { service: 'unibox:threads:[threadKey]', action: 'handler_error', fallbackMessage: 'Failed to fetch thread detail', request });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ threadKey: string }> }
) {
  const params = await context.params;
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    let threadKey = params.threadKey;
    try {
      threadKey = decodeURIComponent(params.threadKey);
    } catch {
      threadKey = params.threadKey;
    }
    const body = await request.json().catch(() => ({}));
    const badInput = inputError(body);
    if (badInput) return badInput;
    const admin = createAdminClient();

    // 1. Explicit Read / Unread toggle
    if (typeof body.is_read === 'boolean') {
      const { data: threadExists } = await admin
        .from('messages')
        .select('id')
        .eq('workspace_id', workspace.id)
        .eq('thread_key', threadKey)
        .limit(1)
        .maybeSingle();

      if (!threadExists) {
        return NextResponse.json({ success: false, error: 'Thread not found' }, { status: 404 });
      }

      const { error: readErr } = await admin
        .from('messages')
        .update({ is_read: body.is_read })
        .eq('workspace_id', workspace.id)
        .eq('thread_key', threadKey)
        .eq('direction', 'inbound');

      if (readErr) {
        return safeApiError(readErr, { service: 'unibox:threads:[threadKey]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }
      return NextResponse.json({ success: true, threadKey, is_read: body.is_read });
    }

    // 2. CRM Status & Notes update (campaign-linked OR organic/unlinked thread)
    if (body.crm_status !== undefined || typeof body.crm_notes === 'string') {
      const crmStatus = typeof body.crm_status === 'string' ? body.crm_status.trim() : undefined;
      const crmNotes = typeof body.crm_notes === 'string' ? body.crm_notes : undefined;

      if (crmStatus && !VALID_CRM_STATUSES.includes(crmStatus)) {
        return NextResponse.json(
          {
            success: false,
            error: `Invalid crm_status. Must be one of: ${VALID_CRM_STATUSES.join(', ')}`,
          },
          { status: 400 }
        );
      }

      const { data: threadMsgs } = await admin
        .from('messages')
        .select('campaign_lead_id, campaign_id, lead_id, direction, from_email, to_email')
        .eq('workspace_id', workspace.id)
        .eq('thread_key', threadKey)
        .order('received_at', { ascending: false })
        .limit(10);

      if (!threadMsgs || threadMsgs.length === 0) {
        return NextResponse.json({ success: false, error: 'Thread not found' }, { status: 404 });
      }

      const sampleInbound = threadMsgs.find((m: any) => m.direction === 'inbound');
      const prospectEmail = (
        sampleInbound?.from_email ||
        threadMsgs[0]?.to_email ||
        threadMsgs[0]?.from_email ||
        ''
      )
        .trim()
        .toLowerCase();

      let campaignLeadId: string | null =
        threadMsgs.find((m: any) => m.campaign_lead_id)?.campaign_lead_id || null;

      if (!campaignLeadId && prospectEmail) {
        const { data: matchedByEmail } = await admin
          .from('campaign_leads')
          .select('id, leads!inner(email)')
          .eq('workspace_id', workspace.id)
          .ilike('leads.email', prospectEmail)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (matchedByEmail?.id) {
          campaignLeadId = matchedByEmail.id;
        }
      }

      const nowIso = new Date().toISOString();

      if (campaignLeadId) {
        const updatePayload: Record<string, any> = { updated_at: nowIso };
        if (crmStatus) updatePayload.crm_status = crmStatus;
        if (crmStatus === 'unsubscribe') {
          updatePayload.status = 'unsubscribed';
          updatePayload.unsubscribed_at = nowIso;
          updatePayload.next_send_at = null;
        }
        if (typeof crmNotes === 'string') updatePayload.crm_notes = crmNotes;

        const { data: updatedCl, error: updErr } = await admin
          .from('campaign_leads')
          .update(updatePayload)
          .eq('id', campaignLeadId)
          .eq('workspace_id', workspace.id)
          .select('*, leads(*)')
          .single();

        if (updErr || !updatedCl) {
          return safeApiError(updErr, { service: 'unibox:threads:[threadKey]', action: 'handler_error', fallbackMessage: 'Failed to update campaign lead CRM', request });
        }

        const resolvedEmail = (updatedCl.leads?.email || prospectEmail || '').toLowerCase();
        if (crmStatus === 'unsubscribe' && resolvedEmail) {
          await admin.from('global_blocklist').upsert(
            {
              workspace_id: workspace.id,
              value: resolvedEmail,
              type: 'email',
              reason: 'unsubscribed',
              resubscribed_at: null,
            },
            { onConflict: 'workspace_id,value' }
          );
        }

        if (crmStatus === 'unsubscribe' || crmStatus === 'wrong_person') {
          await enforceCampaignAutoSuppression({
            workspaceId: workspace.id,
            campaignId: updatedCl.campaign_id,
            campaignLeadId: updatedCl.id,
            prospectEmail: resolvedEmail,
            crmIntent: crmStatus,
            isUnsubscribeIntent: crmStatus === 'unsubscribe',
            isAutoReplyProb: 0,
            nowIso,
          });
        }

        // a teammate marking the reply interested counts the same as the reply saying so
        if (isReplyStage(crmStatus)) {
          await dealFromReply(clientStore(admin), {
            workspaceId: workspace.id,
            channel: 'email',
            status: crmStatus,
            leadId: updatedCl.lead_id,
            email: resolvedEmail,
            campaignLeadId: updatedCl.id,
            threadKey,
          });
        }

        if (crmStatus) {
          after(async () => {
            try {
              await dispatchWebhookEvent(workspace.id, 'lead.status_changed', {
                campaign_lead_id: updatedCl.id,
                campaign_id: updatedCl.campaign_id,
                lead_id: updatedCl.lead_id,
                email: resolvedEmail,
                crm_status: updatedCl.crm_status,
                crm_notes: updatedCl.crm_notes,
                timestamp: Date.now(),
              });
            } catch (e) {
              console.warn('Webhook dispatch failed for lead.status_changed:', e);
            }
          });

          await evaluateAndEnrollSubsequences({
            workspaceId: workspace.id,
            campaignId: updatedCl.campaign_id,
            campaignLeadId: updatedCl.id,
            crmStatus: updatedCl.crm_status,
          }).catch((e) => console.warn('Subsequence evaluation warning:', e));
        }

        return NextResponse.json({
          success: true,
          threadKey,
          campaign_lead_id: updatedCl.id,
          crm_status: updatedCl.crm_status,
          crm_notes: updatedCl.crm_notes,
        });
      }

      // Organic / unlinked thread: persist in unibox_thread_states
      const { data: existingState } = await admin
        .from('unibox_thread_states')
        .select('crm_status, crm_notes')
        .eq('workspace_id', workspace.id)
        .eq('thread_key', threadKey)
        .maybeSingle();

      const nextStatus = crmStatus || existingState?.crm_status || 'lead';
      const nextNotes = typeof crmNotes === 'string' ? crmNotes : existingState?.crm_notes ?? null;

      const { data: upsertedState, error: stateErr } = await admin
        .from('unibox_thread_states')
        .upsert(
          {
            workspace_id: workspace.id,
            thread_key: threadKey,
            crm_status: nextStatus,
            crm_notes: nextNotes,
            updated_by_user_id: user.id,
            updated_at: nowIso,
          },
          { onConflict: 'workspace_id,thread_key' }
        )
        .select()
        .single();

      if (stateErr) {
        return safeApiError(stateErr, { service: 'unibox:threads:[threadKey]', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }

      if (crmStatus === 'unsubscribe' && prospectEmail) {
        await admin.from('global_blocklist').upsert(
          {
            workspace_id: workspace.id,
            value: prospectEmail,
            type: 'email',
            reason: 'unsubscribed',
            resubscribed_at: null,
          },
          { onConflict: 'workspace_id,value' }
        );
      }

      return NextResponse.json({
        success: true,
        threadKey,
        campaign_lead_id: null,
        crm_status: upsertedState.crm_status,
        crm_notes: upsertedState.crm_notes,
      });
    }

    // 3. Thread assignment
    if ('assigned_to_user_id' in body) {
      const assignedToUserId = body.assigned_to_user_id
        ? String(body.assigned_to_user_id).trim()
        : null;

      const outcome = await assignUniboxThread({
        workspaceId: workspace.id,
        workspaceOwnerId: workspace.owner_id,
        threadKey,
        assignedToUserId,
        actorUserId: user.id,
        actorEmail: user.email,
        request,
      });

      return NextResponse.json(outcome.body, { status: outcome.status });
    }

    return NextResponse.json(
      { success: false, error: 'No valid update fields provided' },
      { status: 400 }
    );
  } catch (err: any) {
    const wsErr = handleWorkspaceError(err);
    if (wsErr) return wsErr;
    return safeApiError(err, { service: 'unibox:threads:[threadKey]', action: 'handler_error', fallbackMessage: 'Failed to update thread', request });
  }
}
