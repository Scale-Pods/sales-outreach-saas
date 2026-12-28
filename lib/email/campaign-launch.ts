/**
 * Starting a campaign, shared by the customer's own Start button
 * (app/api/email/campaigns/[id]/start) and the developer console
 * (app/api/email/admin/workspaces/[id]/campaigns/[campaignId]/start), so both run the same checks:
 * an assigned inbox, valid schedule settings, no step window conflict, no exact step in the past.
 * On start it skips suppressed leads, sets step 1 send times and runs the copy check.
 */
import { fetchAllRows, queryInChunks, writeInChunks } from '@/lib/email/chunked-supabase';
import {
  detectStepWindowConflict,
  inspectExactStepGlobalWindow,
  validateCampaignSettings,
} from '@/lib/email/schedule-engine';
import { rescheduleStepOnePendingLeads } from '@/lib/email/lead-schedule';
import { auditCampaignStepCopy } from '@/lib/email/decision-engine';
import { findActiveSuppressions } from '@/lib/email/suppression';

export type LaunchResult =
  | { ok: true; campaign: any; copyAudit: any; suppressedSkipped: number; message: string }
  | { ok: false; status: number; error: string };

export interface LaunchOptions {
  /**
   * Extra checks the console runs before starting: at least one assigned inbox that is on and
   * connected, and at least one lead waiting to send. The customer's own Start keeps its old checks.
   */
  requireUsableInbox?: boolean;
  requireLeads?: boolean;
  /** Filter campaign_accounts by workspace too (needed with a service client). */
  scopeAccountsToWorkspace?: boolean;
}

export async function launchCampaign(
  supabase: any,
  workspaceId: string,
  campaignId: string,
  opts: LaunchOptions = {}
): Promise<LaunchResult> {
  let accountsQuery = supabase.from('campaign_accounts').select('email_account_id').eq('campaign_id', campaignId);
  if (opts.scopeAccountsToWorkspace) accountsQuery = accountsQuery.eq('workspace_id', workspaceId);
  const { data: accounts } = await accountsQuery;

  if (!accounts || accounts.length === 0) {
    return { ok: false, status: 400, error: 'Cannot start campaign without any assigned sending accounts' };
  }

  const [{ data: campBeforeStart }, { data: campStepsBeforeStart }] = await Promise.all([
    supabase.from('campaigns').select('*').eq('id', campaignId).eq('workspace_id', workspaceId).single(),
    supabase.from('campaign_steps').select('*').eq('campaign_id', campaignId).order('step_order', { ascending: true }),
  ]);

  if (!campBeforeStart) {
    return { ok: false, status: 404, error: 'Campaign not found' };
  }

  // an outreach makes its email campaign before the email is written; a blank one must not go out
  if (campBeforeStart.outreach_id) {
    const blank = (campStepsBeforeStart || []).some((st: any) =>
      (Array.isArray(st.variants) ? st.variants : []).some(
        (v: any) => !/<img\b/i.test(String(v?.body || '')) && !String(v?.body || '').replace(/<[^>]*>|&nbsp;/g, '').trim()
      )
    );
    if (blank) return { ok: false, status: 400, error: 'An email here has no text yet. Write it first.' };
  }

  if (opts.requireUsableInbox) {
    const ids = accounts.map((a: any) => a.email_account_id).filter(Boolean);
    const { data: inboxes } = await supabase
      .from('email_accounts')
      .select('id, is_active, connection_status, status')
      .eq('workspace_id', workspaceId)
      .in('id', ids);
    const usable = (inboxes || []).filter(
      (i: any) => i.is_active && i.connection_status !== 'needs_reconnect' && i.status !== 'needs_reconnect'
    );
    if (usable.length === 0) {
      return {
        ok: false,
        status: 400,
        error: 'None of the inboxes on this campaign is on and connected. Turn one on or reconnect it first.',
      };
    }
  }

  if (opts.requireLeads) {
    const { data: waiting } = await supabase
      .from('campaign_leads')
      .select('id')
      .eq('campaign_id', campaignId)
      .eq('workspace_id', workspaceId)
      .in('status', ['pending', 'queued'])
      .limit(1);
    if (!waiting || waiting.length === 0) {
      return { ok: false, status: 400, error: 'This campaign has no leads waiting to send. Add leads first.' };
    }
  }

  const settingsValidation = validateCampaignSettings(campBeforeStart);
  if (!settingsValidation.valid) {
    return { ok: false, status: 400, error: String(settingsValidation.error || 'Invalid campaign settings') };
  }

  for (const st of campStepsBeforeStart || []) {
    if (st.schedule_mode === 'window') {
      const conflict = detectStepWindowConflict(st, campBeforeStart);
      if (conflict.hasConflict) {
        return { ok: false, status: 400, error: `Step ${st.step_order}: ${conflict.message}` };
      }
    }
    if (st.schedule_mode === 'exact' && st.exact_send_at) {
      const exactInfo = inspectExactStepGlobalWindow(st.exact_send_at, campBeforeStart);
      if (exactInfo.isPast) {
        return {
          ok: false,
          status: 400,
          error: `Step ${st.step_order}: Exact Date & Time (${exactInfo.localFormatted || st.exact_send_at} ${campBeforeStart.timezone || 'UTC'}) is already in the past. Choose a future time before launching.`,
        };
      }
    }
  }

  const { data: updated, error: updErr } = await supabase
    .from('campaigns')
    .update({ status: 'active', pause_reason: null, updated_at: new Date().toISOString() })
    .eq('id', campaignId)
    .eq('workspace_id', workspaceId)
    .select('*')
    .single();

  if (updErr || !updated) {
    return { ok: false, status: 404, error: 'Campaign not found' };
  }

  // Scrub any actively suppressed pending/queued leads right at campaign launch
  let suppressedSkipped = 0;
  // All pending rows, not just the first 1,000 PostgREST returns by default.
  const { rows: pendingEnrollments } = await fetchAllRows<any>(
    () =>
      supabase
        .from('campaign_leads')
        .select('id, leads!inner(email)')
        .eq('campaign_id', campaignId)
        .eq('workspace_id', workspaceId)
        .in('status', ['pending', 'queued']),
    { maxRows: 200_000 }
  );

  if (pendingEnrollments && pendingEnrollments.length > 0) {
    const lookupKeys = Array.from(
      new Set(
        pendingEnrollments.flatMap((row: any) => {
          const em = String(row.leads?.email || '').toLowerCase().trim();
          const dom = em.split('@')[1] || '';
          return dom ? [em, dom] : em ? [em] : [];
        })
      )
    );
    // Chunked so a big campaign doesn't build one URL too long for the API.
    const activeSuppressions = await queryInChunks(
      lookupKeys,
      (chunk) => findActiveSuppressions(supabase, workspaceId, chunk),
      { chunkSize: 200, concurrency: 4 }
    );
    if (activeSuppressions.length > 0) {
      const suppressedSet = new Set(activeSuppressions.map((s: any) => String(s.value || '').toLowerCase().trim()));
      const idsToSuppress = pendingEnrollments
        .filter((row: any) => {
          const em = String(row.leads?.email || '').toLowerCase().trim();
          const dom = em.split('@')[1] || '';
          return suppressedSet.has(em) || (Boolean(dom) && suppressedSet.has(dom));
        })
        .map((row: any) => row.id);

      if (idsToSuppress.length > 0) {
        suppressedSkipped = idsToSuppress.length;
        const nowIso = new Date().toISOString();
        await writeInChunks(
          idsToSuppress,
          async (chunk) => {
            const { error } = await supabase
              .from('campaign_leads')
              .update({
                status: 'unsubscribed',
                crm_status: 'unsubscribe',
                unsubscribed_at: nowIso,
                next_send_at: null,
                dispatch_lock_until: null,
                last_error: 'suppressed: unsubscribed',
                updated_at: nowIso,
              })
              .in('id', chunk)
              .eq('workspace_id', workspaceId);
            if (error) throw new Error(error.message);
            return chunk.length;
          },
          { chunkSize: 200 }
        );
      }
    }
  }

  // Sync initial next_send_at for pending Step 1 leads if Step 1 has exact/window/delay scheduling
  const { data: step1 } = await supabase
    .from('campaign_steps')
    .select('*')
    .eq('campaign_id', campaignId)
    .eq('step_order', 1)
    .maybeSingle();

  if (step1) {
    // Lead-timezone campaigns get one time per lead; others one time for all.
    await rescheduleStepOnePendingLeads(supabase, {
      campaign: { ...updated, id: campaignId },
      workspaceId,
      step1,
    });
  }

  // Pre-launch Copy Readiness Audit via Gemini Decision 1 (non-blocking telemetry persistence)
  let copyAudit: any = null;
  try {
    const { data: allSteps } = await supabase
      .from('campaign_steps')
      .select('step_order, variants')
      .eq('campaign_id', campaignId)
      .order('step_order', { ascending: true });
    if (allSteps && allSteps.length > 0) {
      copyAudit = await auditCampaignStepCopy({ workspaceId, campaignName: updated.name, steps: allSteps });
      await supabase
        .from('campaigns')
        .update({
          copy_readiness_score: copyAudit.readiness_score,
          copy_warnings: copyAudit.warnings,
          copy_checked_at: new Date().toISOString(),
        })
        .eq('id', campaignId)
        .eq('workspace_id', workspaceId);
    }
  } catch {
    // Never block campaign launch if copy audit fails
  }

  return {
    ok: true,
    campaign: copyAudit
      ? { ...updated, copy_readiness_score: copyAudit.readiness_score, copy_warnings: copyAudit.warnings }
      : updated,
    copyAudit,
    suppressedSkipped,
    message:
      suppressedSkipped > 0
        ? `Campaign started (${suppressedSkipped} suppressed lead${suppressedSkipped === 1 ? '' : 's'} skipped)`
        : 'Campaign started successfully',
  };
}
