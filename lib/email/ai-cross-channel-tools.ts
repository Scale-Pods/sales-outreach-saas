import { createAdminClient } from '@/lib/email/supabase/admin';
import { findActiveSuppressions } from './suppression';
import { queryInChunks } from './chunked-supabase';
import { orIlikeContains } from './postgrest-filter';
import { getWorkerHeartbeats } from '@/lib/email/worker-heartbeats';
import { getWorkspaceQuota } from '@/lib/email/quotas';
import { recordAuditLog } from '@/lib/email/audit-log';
import {
  PendingAction,
  PendingActionSchema,
  type DiffPreviewRow,
} from '@/lib/email/ai-ops-schemas';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function trimToolResultPayload(payload: any, maxChars = 12000): any {
  const serializeSafe = (val: any): string => {
    try {
      return JSON.stringify(val);
    } catch {
      return String(val ?? '');
    }
  };

  if (serializeSafe(payload).length <= maxChars) return payload;

  const compactNode = (val: any, depth = 0): any => {
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') {
      return val.length > 1400 ? `${val.slice(0, 1400)}... [truncated ${val.length - 1400} chars]` : val;
    }
    if (typeof val !== 'object') return val;
    if (Array.isArray(val)) {
      const cap = depth === 0 ? 25 : 15;
      const sliced = val.slice(0, cap).map((item) => compactNode(item, depth + 1));
      if (val.length > cap) {
        return [...sliced, { _truncated_items: val.length - cap }];
      }
      return sliced;
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (typeof k === 'string' && /secret|password|token|api_key|encrypted/i.test(k)) {
        continue;
      }
      out[k] = compactNode(v, depth + 1);
    }
    return out;
  };

  const compacted = compactNode(payload, 0);
  const raw = serializeSafe(compacted);
  if (raw.length <= maxChars) return compacted;

  return {
    truncated: true,
    notice: `Tool output exceeded ${maxChars} chars (${raw.length} chars) and was trimmed for speed.`,
    preview: raw.slice(0, maxChars - 256),
  };
}

export function formatDiffValue(val: unknown): string {
  if (val === null || val === undefined) return '(unset)';
  if (Array.isArray(val)) return val.length ? val.join(', ') : '(empty)';
  if (typeof val === 'boolean') return val ? 'Enabled' : 'Disabled';
  const s = String(val).replace(/\s+/g, ' ').trim();
  return s.length > 120 ? `${s.slice(0, 117)}...` : s || '(empty)';
}

export function buildDiffPreview(
  beforeObj: Record<string, any> | null | undefined,
  afterObj: Record<string, any> | null | undefined
): DiffPreviewRow[] {
  const rows: DiffPreviewRow[] = [];
  if (!afterObj) return rows;
  for (const [field, nextVal] of Object.entries(afterObj)) {
    if (nextVal === undefined) continue;
    const prevVal = beforeObj ? beforeObj[field] : undefined;
    const beforeStr = formatDiffValue(prevVal);
    const afterStr = formatDiffValue(nextVal);
    if (beforeStr === afterStr) continue;
    rows.push({ field, before: beforeStr, after: afterStr });
  }
  return rows.slice(0, 20);
}

export const CROSS_CHANNEL_TOOLS: Array<{ type: 'function'; function: any }> = [
  {
    type: 'function',
    function: {
      name: 'draft_unibox_reply',
      description:
        'Read an email Unibox thread (lead, campaign context, and recent inbound/outbound messages) so you can draft an editable reply without sending anything automatically.',
      parameters: {
        type: 'object',
        properties: {
          thread_key: { type: 'string', description: 'Unibox thread_key or activeThreadKey' },
          intent_hint: {
            type: 'string',
            description: 'Optional tone or goal for the draft (e.g. handle objection, share calendar link).',
          },
        },
        required: ['thread_key'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_leads',
      description: 'Search workspace leads across campaigns by name, email, company, phone, or CRM status.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search string matching email, first/last name, company, or phone' },
          crm_status: { type: 'string', description: 'Optional CRM status filter' },
          limit: { type: 'integer', description: 'Max leads to return (default 15, max 25)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_workspace_health_and_quotas',
      description:
        'Get Email workspace health summary: plan tier, monthly quotas/usage, worker heartbeats, connected inbox counts, and campaign totals (secrets always excluded).',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_move_leads_to_campaign',
      description:
        'Propose enrolling or moving specific workspace leads (by email list or lead_ids) into a target campaign, optionally removing from a source campaign. Requires user approval.',
      parameters: {
        type: 'object',
        properties: {
          target_campaign_id: { type: 'string', description: 'Target campaign UUID or name' },
          source_campaign_id: { type: 'string', description: 'Optional source campaign UUID or name to remove from' },
          lead_emails: { type: 'array', items: { type: 'string' } },
          lead_ids: { type: 'array', items: { type: 'string' } },
          summary: { type: 'string' },
        },
        required: ['target_campaign_id'],
      },
    },
  },
];

export const CROSS_CHANNEL_TOOL_LABELS: Record<string, { start: string; done: string }> = {
  draft_unibox_reply: { start: 'Reading Unibox thread context...', done: 'Prepared Unibox reply context' },
  search_leads: { start: 'Searching workspace leads...', done: 'Searched workspace leads' },
  get_workspace_health_and_quotas: {
    start: 'Checking workspace health & quotas...',
    done: 'Checked workspace health & quotas',
  },
  propose_move_leads_to_campaign: {
    start: 'Staging Lead move proposal...',
    done: 'Staged Lead move card',
  },
};

export interface CrossChannelPageContextHint {
  activeCampaignId?: string | null;
  activeThreadKey?: string | null;
}

export interface SourceBadge {
  title: string;
  url: string;
  type: 'live_data' | 'help_article';
}

async function resolveWorkspaceCampaign(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  identifier: string
) {
  const clean = String(identifier || '').trim();
  if (!clean) return { found: false as const, error: 'Missing campaign identifier.' };

  const q = admin
    .from('campaigns')
    .select('id, name, status, cadence_days, timezone, created_at')
    .eq('workspace_id', workspaceId);

  if (UUID_RE.test(clean)) {
    const { data, error } = await q.eq('id', clean).maybeSingle();
    if (error) return { found: false as const, error: error.message };
    if (!data) return { found: false as const, error: 'Target campaign not found in workspace.' };
    return { found: true as const, campaign: data };
  }

  const { data, error } = await q.ilike('name', `%${clean}%`).order('created_at', { ascending: false }).limit(5);
  if (error) return { found: false as const, error: error.message };
  if (!data || data.length === 0) return { found: false as const, error: `No campaign matching "${clean}".` };
  if (data.length > 1 && data[0].name.toLowerCase() !== clean.toLowerCase()) {
    return {
      found: false as const,
      ambiguous: true,
      matches: data.map((c: any) => ({ id: c.id, name: c.name, status: c.status })),
      error: `Multiple campaigns matched "${clean}". Specify the exact campaign ID.`,
    };
  }
  return { found: true as const, campaign: data[0] };
}

/** Replaces a lead's embedded campaign rows with one crm_status: the most recently changed. */
export function withLatestCrmStatus(lead: any): any {
  const { campaign_leads: links, ...rest } = lead || {};
  const newest = [...(Array.isArray(links) ? links : links ? [links] : [])].sort((a: any, b: any) =>
    String(b?.updated_at || '').localeCompare(String(a?.updated_at || ''))
  )[0];
  return { ...rest, crm_status: newest?.crm_status || 'lead' };
}

export async function executeCrossChannelReadTool(params: {
  fnName: string;
  args: Record<string, any>;
  workspaceId: string;
  pageContext?: CrossChannelPageContextHint | null;
  addSource: (src: SourceBadge) => void;
}): Promise<any | null> {
  const admin = createAdminClient();
  const { fnName, args, workspaceId, pageContext, addSource } = params;

  if (fnName === 'draft_unibox_reply') {
    const threadKey = String(args.thread_key || pageContext?.activeThreadKey || '').trim();
    if (!threadKey) {
      return { error: 'No thread_key provided and no active Unibox thread is open.' };
    }
    const { data: threadMsgs, error } = await admin
      .from('messages')
      .select(
        'id, direction, from_email, to_email, subject, body_text, created_at, campaign_id, lead_id, email_account_id'
      )
      .eq('workspace_id', workspaceId)
      .eq('thread_key', threadKey)
      .order('created_at', { ascending: false })
      .limit(10);

    if (error) return { error: error.message };
    if (!threadMsgs || threadMsgs.length === 0) {
      return { error: `No messages found for thread_key "${threadKey}" in workspace.` };
    }

    const latest = threadMsgs[0];
    const [leadRes, campRes] = await Promise.all([
      latest.lead_id
        ? admin
            .from('leads')
            .select('id, email, first_name, last_name, company, job_title, campaign_leads(crm_status, updated_at)')
            .eq('workspace_id', workspaceId)
            .eq('id', latest.lead_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      latest.campaign_id
        ? admin
            .from('campaigns')
            .select('id, name, status')
            .eq('workspace_id', workspaceId)
            .eq('id', latest.campaign_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    addSource({ title: 'Live Unibox Thread', url: '/dashboard/email?tab=unibox', type: 'live_data' });
    return trimToolResultPayload({
      thread_key: threadKey,
      intent_hint: args.intent_hint || null,
      lead: leadRes.data ? withLatestCrmStatus(leadRes.data) : null,
      campaign: campRes.data || null,
      recent_messages_newest_first: threadMsgs.map((m: any) => ({
        direction: m.direction,
        from: m.from_email,
        to: m.to_email,
        subject: m.subject,
        body: String(m.body_text || '').slice(0, 1200),
        created_at: m.created_at,
      })),
      instruction:
        'Draft a helpful, concise email reply in Markdown for the user to review and copy/send from Unibox. Never claim the reply was already sent.',
    });
  }

  if (fnName === 'search_leads') {
    const term = String(args.query || '').replace(/[(),*%]/g, ' ').trim();
    const limit = Math.min(25, Math.max(1, Number(args.limit || 15)));
    let q = admin
      .from('leads')
      .select(
        // The CRM status is stored per campaign (campaign_leads), not on the lead itself.
        `id, email, first_name, last_name, company, job_title, phone, created_at, campaign_leads${
          args.crm_status ? '!inner' : ''
        }(crm_status, updated_at)`
      )
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (args.crm_status) {
      q = q.eq('campaign_leads.crm_status', String(args.crm_status));
    }
    if (term) {
      q = q.or(orIlikeContains(['email', 'first_name', 'last_name', 'company', 'phone'], term));
    }

    const { data: leads, error } = await q;
    if (error) return { error: error.message };
    addSource({ title: 'Workspace Leads CRM', url: '/dashboard/leads', type: 'live_data' });
    const rows = (leads || []).map(withLatestCrmStatus);
    return trimToolResultPayload({ count: rows.length, leads: rows });
  }

  if (fnName === 'get_workspace_health_and_quotas') {
    const [quota, workers, inboxesRes, campsRes] = await Promise.all([
      getWorkspaceQuota(workspaceId).catch(() => null),
      getWorkerHeartbeats().catch(() => null),
      admin
        .from('email_accounts')
        .select('id, is_active, connection_status, daily_send_limit, emails_sent_today')
        .eq('workspace_id', workspaceId),
      admin
        .from('campaigns')
        .select('id, status')
        .eq('workspace_id', workspaceId),
    ]);

    const inboxes = inboxesRes.data || [];
    const camps = campsRes.data || [];

    addSource({ title: 'Workspace Health & Quotas', url: '/dashboard/email', type: 'live_data' });
    return trimToolResultPayload({
      quota,
      workers,
      email: {
        total_inboxes: inboxes.length,
        active_inboxes: inboxes.filter((a: any) => a.is_active).length,
        total_daily_capacity: inboxes.reduce((sum: number, a: any) => sum + Number(a.daily_send_limit || 0), 0),
        sent_today: inboxes.reduce((sum: number, a: any) => sum + Number(a.emails_sent_today || 0), 0),
        email_campaigns_total: camps.length,
        email_campaigns_active: camps.filter((c: any) => c.status === 'active').length,
      },
    });
  }

  return null;
}

export async function stageCrossChannelProposalTool(params: {
  fnName: string;
  args: Record<string, any>;
  workspaceId: string;
  pageContext?: CrossChannelPageContextHint | null;
  stagePendingAction: (action: PendingAction) => void;
  getStagedCount: () => number;
}): Promise<any | null> {
  const admin = createAdminClient();
  const { fnName, args, workspaceId, stagePendingAction, getStagedCount } = params;

  if (fnName === 'propose_move_leads_to_campaign') {
    const targetRes = await resolveWorkspaceCampaign(
      admin,
      workspaceId,
      String(args.target_campaign_id || '')
    );
    if (!targetRes.found) return targetRes;

    let sourceCamp: { id: string; name: string } | null = null;
    if (args.source_campaign_id) {
      const srcRes = await resolveWorkspaceCampaign(admin, workspaceId, String(args.source_campaign_id));
      if (srcRes.found) sourceCamp = { id: srcRes.campaign.id, name: srcRes.campaign.name };
    }

    const wantedIds = Array.isArray(args.lead_ids)
      ? args.lead_ids.filter((id: any) => UUID_RE.test(String(id))).map(String)
      : [];
    const wantedEmails = Array.isArray(args.lead_emails)
      ? args.lead_emails.map((e: any) => String(e).trim().toLowerCase()).filter(Boolean)
      : [];

    if (wantedIds.length === 0 && wantedEmails.length === 0) {
      return { error: 'Specify at least one lead_id or lead_email to move.' };
    }

    let matchedLeads: any[] = [];
    if (wantedIds.length > 0) {
      const { data } = await admin
        .from('leads')
        .select('id, email')
        .eq('workspace_id', workspaceId)
        .in('id', wantedIds.slice(0, 500));
      matchedLeads.push(...(data || []));
    }
    if (wantedEmails.length > 0) {
      const { data } = await admin
        .from('leads')
        .select('id, email')
        .eq('workspace_id', workspaceId)
        .in('email', wantedEmails.slice(0, 500));
      matchedLeads.push(...(data || []));
    }

    const dedupMap = new Map<string, string>();
    for (const l of matchedLeads) {
      if (l?.id) dedupMap.set(l.id, String(l.email || ''));
    }
    const leadIds = Array.from(dedupMap.keys());
    const leadEmails = Array.from(dedupMap.values()).filter(Boolean);
    if (leadIds.length === 0) {
      return { error: 'No matching leads found in your active workspace.' };
    }

    const diff_preview: DiffPreviewRow[] = [
      {
        field: 'target_campaign',
        before: sourceCamp ? sourceCamp.name : 'Unassigned / Existing Lists',
        after: targetRes.campaign.name,
      },
      {
        field: 'lead_count',
        before: '0 enrolled in target',
        after: `${leadIds.length} lead(s)`,
      },
    ];

    if (targetRes.campaign.status === 'active') {
      diff_preview.push({ field: 'sending', before: 'Not in this campaign', after: 'The campaign is running, so they will be emailed' });
    }

    const parsed = PendingActionSchema.safeParse({
      type: 'move_leads_to_campaign',
      target_campaign_id: targetRes.campaign.id,
      target_campaign_name: targetRes.campaign.name,
      source_campaign_id: sourceCamp?.id || null,
      source_campaign_name: sourceCamp?.name || null,
      lead_ids: leadIds,
      lead_emails: leadEmails.slice(0, 25),
      diff_preview,
      summary: args.summary,
    });
    if (!parsed.success) return { error: `Validation error: ${parsed.error.message}` };
    stagePendingAction(parsed.data);
    return {
      status: 'approval_card_staged',
      staged_count: getStagedCount(),
      action: parsed.data,
    };
  }

  return null;
}

export async function executeCrossChannelPendingAction(params: {
  action: PendingAction;
  workspaceId: string;
  userId: string;
  actorEmail?: string | null;
  sessionId: string;
  messageId: string;
}) {
  const admin = createAdminClient();
  const { action, workspaceId, userId, actorEmail, sessionId, messageId } = params;

  if (action.type === 'move_leads_to_campaign') {
    const { data: targetCamp } = await admin
      .from('campaigns')
      .select('id, name')
      .eq('id', action.target_campaign_id)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (!targetCamp) throw new Error('Target campaign not found in workspace.');

    const { data: ownedLeads } = await admin
      .from('leads')
      .select('id, email')
      .eq('workspace_id', workspaceId)
      .in('id', action.lead_ids);
    const owned = (ownedLeads || []) as Array<{ id: string; email: string | null }>;
    if (owned.length === 0) throw new Error('No matching leads owned by workspace.');

    // Never enroll a blocklisted or unsubscribed contact (by address or domain).
    const keys = Array.from(
      new Set(
        owned.flatMap((l) => {
          const e = String(l.email || '').toLowerCase().trim();
          const d = e.split('@')[1] || '';
          return e ? (d ? [e, d] : [e]) : [];
        })
      )
    );
    const suppressed = await queryInChunks(keys, (chunk) => findActiveSuppressions(admin, workspaceId, chunk), {
      chunkSize: 200,
      concurrency: 4,
    });
    const blocked = new Set(suppressed.map((b: any) => String(b.value || '').toLowerCase().trim()));
    const ownedIds = owned
      .filter((l) => {
        const e = String(l.email || '').toLowerCase().trim();
        return e && !blocked.has(e) && !blocked.has(e.split('@')[1] || '');
      })
      .map((l) => l.id);
    if (ownedIds.length === 0) throw new Error('All selected leads are on the blocklist or unsubscribed.');

    // 'pending' with a due time is what the sender picks up; 'queued' means "claimed by a sender".
    const nowIso = new Date().toISOString();
    const rows = ownedIds.map((leadId: string) => ({
      workspace_id: workspaceId,
      campaign_id: targetCamp.id,
      lead_id: leadId,
      status: 'pending',
      current_step_order: 1,
      next_send_at: nowIso,
    }));

    const { error: upsertErr } = await admin
      .from('campaign_leads')
      .upsert(rows, { onConflict: 'campaign_id,lead_id', ignoreDuplicates: true });
    if (upsertErr) throw new Error(upsertErr.message);

    if (action.source_campaign_id && action.source_campaign_id !== targetCamp.id) {
      await admin
        .from('campaign_leads')
        .delete()
        .eq('workspace_id', workspaceId)
        .eq('campaign_id', action.source_campaign_id)
        .in('lead_id', ownedIds);
    }

    await recordAuditLog({
      workspaceId,
      actorUserId: userId,
      actorEmail,
      action: 'ai.leads_moved_to_campaign',
      resourceType: 'campaign',
      resourceId: targetCamp.id,
      affectedCount: ownedIds.length,
      metadata: {
        triggered_by: 'scalepods_ai',
        session_id: sessionId,
        message_id: messageId,
        source_campaign_id: action.source_campaign_id || null,
      },
    });

    return {
      summary: `Enrolled ${ownedIds.length} lead(s) into "${targetCamp.name}".`,
      scope: 'leads' as const,
      campaignId: targetCamp.id as string,
      affected: {
        scope: 'leads',
        campaignId: targetCamp.id as string,
        count: ownedIds.length,
        items: [{ id: targetCamp.id, name: targetCamp.name }],
      },
    };
  }

  return null;
}
