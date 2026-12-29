import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/email/supabase/server';
import { getActiveWorkspace } from '@/lib/email/workspace';
import { createAdminClient } from '@/lib/email/supabase/admin';
import { classifyUniboxMessage, mapWithConcurrency } from '@/lib/email/decision-engine';
import { enforcePersistentRateLimit } from '@/lib/email/rate-limit';
import { readBoundedJson, safeApiError } from '@/lib/email/security';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * POST /api/unibox/triage
 * Runs `gemini-decision-1` inbound classification on demand or in bounded batches.
 * Credit-efficiency invariant: restricted to messages linked to a workspace campaign
 * (active, paused, or completed), excluding purely organic / non-campaign emails.
 */
export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getSessionUser(request);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const workspace = await getActiveWorkspace(supabase, user, request);
    const rateLimited = await enforcePersistentRateLimit({
      namespace: 'unibox_triage',
      limit: 20,
      windowMs: 60_000,
      userId: workspace.id,
      request,
    });
    if (rateLimited) return rateLimited;

    const parsedBody = await readBoundedJson<Record<string, any>>(request, { input: {}, allowEmpty: true });
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const mode = body.mode === 'untriaged_batch' ? 'untriaged_batch' : 'single';
    const threadKey = typeof body.threadKey === 'string' ? body.threadKey.trim() : '';
    const force = body.force === true;
    const admin = createAdminClient();

    if (mode === 'untriaged_batch') {
      const limit = Math.min(Math.max(1, Number(body.limit || 50)), 50);

      // Query untriaged inbound messages linked to ANY workspace campaign (active, paused, completed)
      const { data: candidates, error: qErr } = await admin
        .from('messages')
        .select(`
          id,
          thread_key,
          campaign_id,
          campaign_lead_id,
          from_email,
          subject,
          body_text,
          triaged_at,
          campaigns!inner ( id, name, status ),
          campaign_leads ( id, crm_status )
        `)
        .eq('workspace_id', workspace.id)
        .eq('direction', 'inbound')
        .is('triaged_at', null)
        .order('received_at', { ascending: false })
        .limit(limit * 3);

      if (qErr) {
        return safeApiError(qErr, { service: 'unibox:triage', action: 'db_or_internal_error', fallbackMessage: 'Request failed. Please try again.', request });
      }

      // Deduplicate by thread_key (latest untriaged message per active-campaign thread)
      const seenThreads = new Set<string>();
      const batchTargets: any[] = [];
      for (const row of candidates || []) {
        if (!row.thread_key || seenThreads.has(row.thread_key)) continue;
        seenThreads.add(row.thread_key);
        batchTargets.push(row);
        if (batchTargets.length >= limit) break;
      }

      if (batchTargets.length === 0) {
        return NextResponse.json({
          success: true,
          triaged: 0,
          message: 'No untriaged campaign replies found.',
          results: [],
        });
      }

      const results = await mapWithConcurrency(batchTargets, 5, async (msg) => {
        const res = await classifyUniboxMessage({
          workspaceId: workspace.id,
          fromEmail: msg.from_email,
          prospectEmail: msg.from_email,
          subject: msg.subject,
          body: msg.body_text || msg.subject || '',
        });

        const nowIso = new Date().toISOString();
        await admin
          .from('messages')
          .update({
            detected_intent: res.crm_intent,
            ai_confidence: res.confidence,
            urgency_score: res.urgency_score,
            classifier_model: res.classifier_model,
            triaged_at: nowIso,
          })
          .eq('id', msg.id)
          .eq('workspace_id', workspace.id);

        const clRaw = Array.isArray(msg.campaign_leads) ? msg.campaign_leads[0] : msg.campaign_leads;
        if (
          clRaw?.id &&
          clRaw.crm_status === 'lead' &&
          res.legacy_crm_status !== 'lead' &&
          res.confidence >= 0.7
        ) {
          await admin
            .from('campaign_leads')
            .update({ crm_status: res.legacy_crm_status, updated_at: nowIso })
            .eq('id', clRaw.id)
            .eq('workspace_id', workspace.id);
        }

        return {
          threadKey: msg.thread_key,
          messageId: msg.id,
          detected_intent: res.crm_intent,
          legacy_crm_status: res.legacy_crm_status,
          ai_confidence: res.confidence,
          urgency_score: res.urgency_score,
          classifier_model: res.classifier_model,
          triaged_at: nowIso,
        };
      });

      return NextResponse.json({
        success: true,
        triaged: results.length,
        results,
      });
    }

    // Single thread mode
    if (!threadKey) {
      return NextResponse.json(
        { success: false, error: 'threadKey is required' },
        { status: 400 }
      );
    }

    const { data: msgs, error: msgErr } = await admin
      .from('messages')
      .select(`
        id,
        thread_key,
        direction,
        campaign_id,
        campaign_lead_id,
        from_email,
        subject,
        body_text,
        detected_intent,
        ai_confidence,
        urgency_score,
        classifier_model,
        triaged_at,
        received_at,
        campaigns ( id, name, status ),
        campaign_leads ( id, crm_status )
      `)
      .eq('workspace_id', workspace.id)
      .eq('thread_key', threadKey)
      .order('received_at', { ascending: false })
      .limit(10);

    if (msgErr || !msgs || msgs.length === 0) {
      return NextResponse.json({ success: false, error: 'Thread not found' }, { status: 404 });
    }

    // Credit-efficiency guard: verify thread is linked to at least one workspace campaign (active, paused, or completed)
    const linkedCampaign = msgs
      .map((m: any) => (Array.isArray(m.campaigns) ? m.campaigns[0] : m.campaigns))
      .find((c: any) => Boolean(c?.id));
    const hasCampaignLink =
      Boolean(linkedCampaign) || msgs.some((m: any) => Boolean(m.campaign_id || m.campaign_lead_id));

    if (!hasCampaignLink) {
      return NextResponse.json(
        {
          success: false,
          code: 'CAMPAIGN_LINK_REQUIRED',
          error:
            'AI triage is restricted to campaign-linked leads; organic/non-campaign emails are excluded to conserve credits.',
        },
        { status: 400 }
      );
    }

    const targetInbound = msgs.find((m: any) => m.direction === 'inbound') || msgs[0];
    const lastOutbound = msgs.find((m: any) => m.direction === 'outbound');

    // Return cached triage unless user explicitly clicked Re-analyze (force=true)
    if (!force && targetInbound.triaged_at && targetInbound.detected_intent) {
      return NextResponse.json({
        success: true,
        cached: true,
        triage: {
          messageId: targetInbound.id,
          threadKey,
          detected_intent: targetInbound.detected_intent,
          ai_confidence: Number(targetInbound.ai_confidence ?? 0),
          urgency_score: Number(targetInbound.urgency_score ?? 0),
          classifier_model: targetInbound.classifier_model || 'gemini-decision-1',
          triaged_at: targetInbound.triaged_at,
        },
      });
    }

    const result = await classifyUniboxMessage({
      workspaceId: workspace.id,
      fromEmail: targetInbound.from_email,
      prospectEmail: targetInbound.from_email,
      subject: targetInbound.subject,
      body: targetInbound.body_text || targetInbound.subject || '',
      lastOutboundTouch: lastOutbound
        ? `${lastOutbound.subject ? `Subject: ${lastOutbound.subject}\n` : ''}${lastOutbound.body_text || ''}`
        : null,
    });

    const nowIso = new Date().toISOString();
    const { error: updErr } = await admin
      .from('messages')
      .update({
        detected_intent: result.crm_intent,
        ai_confidence: result.confidence,
        urgency_score: result.urgency_score,
        classifier_model: result.classifier_model,
        triaged_at: nowIso,
      })
      .eq('id', targetInbound.id)
      .eq('workspace_id', workspace.id);

    if (updErr) {
      return safeApiError(updErr, {
        service: 'unibox-triage',
        action: 'update_message_triage',
        fallbackMessage: 'Failed to save reply triage result.',
        request,
        workspaceId: workspace.id,
      });
    }

    let updatedCrmStatus: string | null = null;
    const clRaw = msgs
      .map((m: any) => (Array.isArray(m.campaign_leads) ? m.campaign_leads[0] : m.campaign_leads))
      .find(Boolean);

    if (
      clRaw?.id &&
      clRaw.crm_status === 'lead' &&
      result.legacy_crm_status !== 'lead' &&
      result.confidence >= 0.7
    ) {
      await admin
        .from('campaign_leads')
        .update({ crm_status: result.legacy_crm_status, updated_at: nowIso })
        .eq('id', clRaw.id)
        .eq('workspace_id', workspace.id);
      updatedCrmStatus = result.legacy_crm_status;
    }

    return NextResponse.json({
      success: true,
      cached: false,
      updated_crm_status: updatedCrmStatus,
      triage: {
        messageId: targetInbound.id,
        threadKey,
        detected_intent: result.crm_intent,
        legacy_crm_status: result.legacy_crm_status,
        ai_confidence: result.confidence,
        urgency_score: result.urgency_score,
        classifier_model: result.classifier_model,
        input_tokens: result.input_tokens,
        output_tokens: result.output_tokens,
        latency_ms: result.latency_ms,
        triaged_at: nowIso,
      },
    });
  } catch (err: any) {
    return safeApiError(err, {
      service: 'unibox-triage',
      action: 'triage',
      fallbackMessage: 'Failed to triage thread.',
      request,
    });
  }
}
