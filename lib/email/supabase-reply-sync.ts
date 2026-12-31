/**
 * Supabase Inbound Reply & Bounce Synchronization Worker
 *
 * Implements real IMAP (ImapFlow + mailparser) and Gmail API sync,
 * incremental last_synced_at cursors, reply-matching against campaign_leads,
 * sequence termination (stop_on_reply), DSN bounce parsing & auto-pausing,
 * and outbound/inbound thread storage in public.messages.
 */

import { simpleParser } from 'mailparser';
import { escapeLikePattern, quotePostgrestValue } from './postgrest-filter';
import { createAdminClient } from './supabase/admin';
import { createSafeImapClient } from './smtp-imap';
import { buildInternalAccountRecord } from './supabase-dispatch';
import {
  ensureFreshGoogleAccessToken,
  getFreshGmailClientForAccount,
  GoogleReconnectRequiredError,
  isInvalidGrantError,
  markAccountNeedsReconnect,
} from './google-auth';
import { ensureFreshMicrosoftToken } from './microsoft';
import { dispatchWebhookEvent, dispatchWebhookNonBlocking } from './supabase-webhooks';
import {
  classifyTransportError,
  parseDsnBounceClassification,
  recordCampaignBounceEvent,
  recordHardBounceAndEnforceKillSwitch,
  sanitizeTransportError,
} from './transport-resilience';
import {
  evaluateAndEnforceCampaignBounceGuard,
  evaluateAndEnforceInboxBounceGuard,
} from './bounce-guard';
import {
  getWorkspaceAiSettings,
  classifyInboundReply,
  generateReplyDraft,
  workspaceAutopilotBlocker,
  workspaceAutopilotSendAt,
} from './supabase-ai-copilot';
import { evaluateAndEnrollSubsequences } from './subsequences';
import { evaluateAndNotifyInboundReply } from './reply-notifications';
import { executeReplyAgentForInbound, findMatchingReplyAgent, readThreadLatestMessageId } from './reply-agent-engine';
import type { InboundTriageResult } from './reply-classifier';
import { resolveAgentSignOff, resolveLeadGreeting } from './reply-agent-guards';
import { cleanMessageForPrompt } from './ai-context';
import {
  createAudienceGateStats,
  recordAudienceGateStat,
  type AudienceGateStats,
} from './agent-audience';
import {
  detectMachineMailPrefilterReason,
  detectOooText,
  detectRfcAutoReply,
  enforceCampaignAutoSuppression,
  extractMinimalHeadersSubset,
  hasExplicitOptOutPhrase,
  isMachineGeneratedInbound,
  isPlatformSystemMailer,
} from './reply-suppression';
import { noteContactEvent } from '@/lib/outreach/contact';
import { dealFromReply } from '@/lib/crm/auto-deal';
import { clientStore } from '@/lib/outreach/store';
import { classifyUniboxMessage } from './decision-engine';
import { agentTriageFrom } from './triage-map';
import { detectSystemMail } from './system-mail';
import { HOLDING_MODEL, getEmailReplyPolicy, sendHoldingReply } from './reply-policy';
import { mayAnswerAutomatically } from './mailbox-claim';
import { emailPause } from './contact-pause';
import { isClosingAck } from '@/lib/agents/reply-policy';
import { withoutQuotedHistory } from './notification-template';
import { assertSafeMailServerHost } from './ssrf';
import { recordWorkerStart, recordWorkerFinish } from './worker-heartbeats';
import { logger } from './logger';
import { recordConnectionEvent, recordJobEvent } from './ops-telemetry';

const GLOBAL_SYNC_LOCK_KEY = '__scalepods_supabase_sync_lock__';


// Message-ID headers come from external senders: quotePostgrestValue keeps
// `,` `(` `)` in them from adding extra filter conditions.

export interface SyncPipelineStats {
  messages_seen: number;
  ingested: number;
  skipped_sync_scope: number;
  prefiltered_by_reason: Record<string, number>;
  llm_classified: number;
  drafted: number;
  gate_blocked_by_reason: Record<string, number>;
}

export function createSyncPipelineStats(): SyncPipelineStats {
  return {
    messages_seen: 0,
    ingested: 0,
    skipped_sync_scope: 0,
    prefiltered_by_reason: {},
    llm_classified: 0,
    drafted: 0,
    gate_blocked_by_reason: {},
  };
}

export interface SupabaseSyncResult {
  success: boolean;
  syncedAccounts: number;
  repliesFound: number;
  bouncesFound: number;
  backlogSkipped?: number;
  timedOutBudget?: boolean;
  autoPausedCampaigns: string[];
  audienceGateStats?: AudienceGateStats;
  syncStats?: SyncPipelineStats;
  details: any[];
}

export function getReplyAutomationMaxAgeHours(): number {
  const raw = Number(process.env.REPLY_AUTOMATION_MAX_AGE_HOURS || 24);
  if (!Number.isFinite(raw) || raw < 1) return 24;
  return Math.floor(raw);
}

export function isInboundMessageBacklog(
  receivedAtIso: string | Date | null | undefined,
  maxAgeHours: number = getReplyAutomationMaxAgeHours(),
  now: Date = new Date()
): boolean {
  if (!receivedAtIso) return false;
  const ts = receivedAtIso instanceof Date ? receivedAtIso.getTime() : new Date(receivedAtIso).getTime();
  if (!Number.isFinite(ts)) return false;
  return now.getTime() - ts > Math.max(1, maxAgeHours) * 3_600_000;
}

export type BackfillCursor =
  | { kind: 'gmail'; beforeEpochSec: number; afterEpochSec: number; targetHistoryId: string }
  | { kind: 'imap'; nextEndSeq: number; minEpochSec: number };

export function parseBackfillCursor(rawCursor: string | null | undefined): BackfillCursor | null {
  if (!rawCursor || typeof rawCursor !== 'string') return null;
  if (rawCursor.startsWith('backfill:')) {
    const [, beforeStr, afterStr, targetHistoryId] = rawCursor.split(':');
    const beforeEpochSec = Number(beforeStr);
    const afterEpochSec = Number(afterStr);
    if (Number.isFinite(beforeEpochSec) && Number.isFinite(afterEpochSec) && targetHistoryId) {
      return { kind: 'gmail', beforeEpochSec, afterEpochSec, targetHistoryId };
    }
    return null;
  }
  if (rawCursor.startsWith('imap_backfill:')) {
    const [, endSeqStr, minEpochStr] = rawCursor.split(':');
    const nextEndSeq = Number(endSeqStr);
    const minEpochSec = Number(minEpochStr);
    if (Number.isFinite(nextEndSeq) && nextEndSeq >= 1 && Number.isFinite(minEpochSec)) {
      return { kind: 'imap', nextEndSeq, minEpochSec };
    }
    return null;
  }
  return null;
}

/** IMAP sync position: the mailbox's UIDVALIDITY and the last UID already synced. */
export function parseImapUidCursor(
  rawCursor: string | null | undefined
): { uidValidity: string; lastUid: number } | null {
  if (!rawCursor || typeof rawCursor !== 'string' || !rawCursor.startsWith('imap_uid:')) return null;
  const [, uidValidity, lastStr] = rawCursor.split(':');
  const lastUid = Number(lastStr);
  if (!uidValidity || !Number.isInteger(lastUid) || lastUid < 0) return null;
  return { uidValidity, lastUid };
}

/**
 * Picks the next IMAP messages to sync: the oldest UIDs after the cursor, up to the
 * limit. The cursor moves to the last UID taken, so the rest come next time.
 * (A search for "N:*" also returns the newest message even when its UID is below N.)
 */
export function planImapUidBatch(params: {
  uidValidity: string;
  lastUid: number;
  pendingUids: number[];
  limit: number;
}): { batch: number[]; nextCursor: string; hasMore: boolean } {
  const fresh = Array.from(new Set(params.pendingUids.filter((u) => Number.isInteger(u) && u > params.lastUid))).sort(
    (a, b) => a - b
  );
  const batch = fresh.slice(0, Math.max(1, params.limit));
  const last = batch.length ? batch[batch.length - 1] : params.lastUid;
  return { batch, nextCursor: `imap_uid:${params.uidValidity}:${last}`, hasMore: fresh.length > batch.length };
}

export function prioritizeInitialBatch<T extends { threadId?: string | null }>(
  items: T[],
  sentThreadIds: Set<string>,
  limit: number
): { selected: T[]; hasMore: boolean } {
  const matched: T[] = [];
  const other: T[] = [];
  for (const item of items) {
    if (item.threadId && sentThreadIds.has(item.threadId)) {
      matched.push(item);
    } else {
      other.push(item);
    }
  }
  const combined = [...matched, ...other];
  return {
    selected: combined.slice(0, limit),
    hasMore: combined.length > limit,
  };
}

export function computeInitialSyncWindowStart(
  lastSyncedAt: string | null | undefined,
  initialDays: number = 7,
  now: Date = new Date()
): Date {
  if (lastSyncedAt) {
    const parsed = new Date(lastSyncedAt);
    if (Number.isFinite(parsed.getTime())) {
      return parsed;
    }
  }
  return new Date(now.getTime() - Math.max(1, initialDays) * 24 * 3600 * 1000);
}

export function isQuietTestAccount(account: {
  email?: string | null;
  smtp_host?: string | null;
  imap_host?: string | null;
}): boolean {
  const fields = [account.email, account.smtp_host, account.imap_host];
  return fields.some((v) => typeof v === 'string' && v.toLowerCase().includes('ethereal.email'));
}

export function computeSyncBackoffUntil(failureCount: number, now: Date = new Date()): string {
  const expMinutes = Math.min(60, Math.pow(2, Math.max(0, Math.min(failureCount - 1, 6))));
  return new Date(now.getTime() + expMinutes * 60_000).toISOString();
}

export function selectFairAccountsForSync<
  T extends { last_synced_at?: string | null; sync_backoff_until?: string | null }
>(
  accounts: T[],
  options: { now?: Date; maxAccounts?: number; ignoreBackoff?: boolean } = {}
): T[] {
  const nowMs = (options.now || new Date()).getTime();
  const eligible = options.ignoreBackoff
    ? [...accounts]
    : accounts.filter((acc) => {
        if (!acc.sync_backoff_until) return true;
        const untilMs = new Date(acc.sync_backoff_until).getTime();
        return !Number.isFinite(untilMs) || untilMs <= nowMs;
      });

  eligible.sort((a, b) => {
    const aMs = a.last_synced_at ? new Date(a.last_synced_at).getTime() : 0;
    const bMs = b.last_synced_at ? new Date(b.last_synced_at).getTime() : 0;
    const normA = Number.isFinite(aMs) ? aMs : 0;
    const normB = Number.isFinite(bMs) ? bMs : 0;
    return normA - normB;
  });

  if (options.maxAccounts && options.maxAccounts > 0) {
    return eligible.slice(0, options.maxAccounts);
  }
  return eligible;
}

export function extractCleanEmail(raw: string | undefined | null): string {
  if (!raw) return '';
  const match = raw.match(/<([^>]+)>/);
  if (match && match[1]) {
    return match[1].trim().toLowerCase();
  }
  return raw.replace(/["\r\n]/g, '').trim().toLowerCase();
}

export function isDeliveryStatusNotification(
  from: string,
  subject: string,
  snippet: string = ''
): boolean {
  const lowerFrom = (from || '').toLowerCase();
  const lowerSub = (subject || '').toLowerCase();
  const lowerSnippet = (snippet || '').toLowerCase();

  const isBounceSender =
    lowerFrom.includes('mailer-daemon') ||
    lowerFrom.includes('postmaster') ||
    lowerFrom.includes('mail-daemon') ||
    lowerFrom.includes('delivery-subsystem');

  const isBounceSubject =
    lowerSub.includes('delivery status notification') ||
    lowerSub.includes('undelivered mail') ||
    lowerSub.includes('failure notice') ||
    lowerSub.includes('returned mail') ||
    lowerSub.includes('mail delivery failed') ||
    lowerSub.includes('message not delivered') ||
    lowerSub.includes('address not found');

  const isBounceSnippet =
    lowerSnippet.includes('550') ||
    lowerSnippet.includes('5.1.1') ||
    lowerSnippet.includes('user unknown') ||
    lowerSnippet.includes('mailbox unavailable') ||
    lowerSnippet.includes('recipient rejected');

  return isBounceSender || isBounceSubject || (isBounceSubject && isBounceSnippet);
}

function extractGmailPayloadBodies(payload: any): { text: string; html: string } {
  let text = '';
  let html = '';

  function walk(part: any) {
    if (!part) return;
    if (part.mimeType === 'text/plain' && part.body?.data) {
      try {
        text += Buffer.from(part.body.data, 'base64url').toString('utf8');
      } catch (_) {}
    } else if (part.mimeType === 'text/html' && part.body?.data) {
      try {
        html += Buffer.from(part.body.data, 'base64url').toString('utf8');
      } catch (_) {}
    }

    if (part.parts && Array.isArray(part.parts)) {
      for (const subPart of part.parts) {
        walk(subPart);
      }
    }
  }

  walk(payload);
  return { text, html };
}

function normalizeReplySubject(subject: string | undefined | null): string {
  if (!subject) return '';
  let s = String(subject).trim().toLowerCase();
  while (/^(?:re|fwd?|aw|sv|vs)\s*:\s*/i.test(s)) {
    s = s.replace(/^(?:re|fwd?|aw|sv|vs)\s*:\s*/i, '').trim();
  }
  return s.replace(/\s+/g, ' ');
}

function wasContacted(row: any): boolean {
  return Boolean(row?.root_message_id || row?.last_message_id || row?.sent_at);
}

function sentTime(row: any): number {
  const t = Date.parse(row?.sent_at || '');
  return Number.isFinite(t) ? t : 0;
}

/**
 * Picks the campaign_lead a message from this address most likely answers.
 * Ignores campaigns that never sent to the lead.
 */
export function pickContactedCandidate(
  candidates: any[],
  opts: { subject?: string | null; receivingAccountId?: string | null } = {}
): any | null {
  const contacted = (candidates || []).filter(wasContacted);
  if (contacted.length === 0) return null;
  const byRecent = [...contacted].sort((a, b) => sentTime(b) - sentTime(a));

  const normSub = normalizeReplySubject(opts.subject);
  if (normSub) {
    const subjectMatches = byRecent.filter((c) => normalizeReplySubject(c.last_subject) === normSub);
    if (subjectMatches.length > 0) {
      return (
        subjectMatches.find((c) => opts.receivingAccountId && c.assigned_account_id === opts.receivingAccountId) ||
        subjectMatches[0]
      );
    }
  }
  if (opts.receivingAccountId) {
    const sameInbox = byRecent.find((c) => c.assigned_account_id === opts.receivingAccountId);
    if (sameInbox) return sameInbox;
  }
  return byRecent[0];
}

async function findContactedCampaignLeadByEmail(
  admin: any,
  workspaceId: string,
  email: string,
  opts: { subject?: string | null; receivingAccountId?: string | null }
): Promise<any | null> {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return null;
  // Lead emails may be stored with capitals, so match case-insensitively.
  const { data: leadRows } = await admin
    .from('leads')
    .select('id, email')
    .eq('workspace_id', workspaceId)
    .ilike('email', escapeLikePattern(clean))
    .limit(5);
  const leadIds = (leadRows || []).map((r: any) => r.id).filter(Boolean);
  if (leadIds.length === 0) return null;

  const { data: candidates } = await admin
    .from('campaign_leads')
    .select('*, leads(*), campaigns(*)')
    .eq('workspace_id', workspaceId)
    .in('lead_id', leadIds)
    .order('created_at', { ascending: false })
    .limit(25);

  return pickContactedCandidate(candidates || [], opts);
}

/** A new Gmail message that could not be read right now. The sync must not move past it. */
export class GmailFetchFailedError extends Error {
  constructor(messageId: string, cause: any) {
    super(`Gmail message ${messageId} could not be read: ${cause?.message || cause}`);
    this.name = 'GmailFetchFailedError';
    (this as any).status = cause?.status || cause?.response?.status || cause?.code;
    (this as any).response = cause?.response;
  }
}

/**
 * Reads one Gmail message, trying again on a passing error. Returns null when it no longer
 * exists. Any other failure throws GmailFetchFailedError: before, the error was only logged and
 * the sync position moved on, so a reply that Gmail failed to hand over once was lost for good.
 */
export async function fetchGmailMessage(gmail: any, id: string, attempts = 3, waitMs = 400): Promise<any | null> {
  let lastErr: any = null;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
    } catch (err: any) {
      const status = Number(err?.status || err?.response?.status || err?.code || 0);
      if (status === 404 || status === 410) return null;
      lastErr = err;
      if (status === 401 || status === 403 || status === 400) break;
      if (i < attempts) await new Promise((r) => setTimeout(r, waitMs * i));
    }
  }
  throw new GmailFetchFailedError(id, lastErr);
}

export const GMAIL_HISTORY_MAX_PAGES = 5;

export interface GmailHistoryRecord {
  id: string;
  messageIds: string[];
}

/**
 * Picks which new Gmail messages to process this sync and where the next sync
 * should start. Whole history records are taken in order until the cap; when
 * anything is left (more records here or more pages on the server) the cursor
 * stops at the last record taken, so nothing is skipped.
 */
export function selectGmailHistoryBatch(
  records: GmailHistoryRecord[],
  opts: { maxMessages: number; moreOnServer: boolean; mailboxHistoryId?: string | null }
): { messageIds: string[]; resumeHistoryId: string | null; truncated: boolean } {
  const ids: string[] = [];
  const seen = new Set<string>();
  let lastTaken: string | null = null;
  let taken = 0;
  for (const rec of records) {
    const fresh = rec.messageIds.filter((id) => !seen.has(id));
    if (ids.length > 0 && ids.length + fresh.length > opts.maxMessages) break;
    for (const id of fresh) {
      seen.add(id);
      ids.push(id);
    }
    lastTaken = rec.id;
    taken++;
  }
  const truncated = opts.moreOnServer || taken < records.length;
  if (truncated) return { messageIds: ids, resumeHistoryId: lastTaken, truncated };
  return { messageIds: ids, resumeHistoryId: opts.mailboxHistoryId || lastTaken, truncated };
}

// The workspace's own sender addresses, reused for 30 seconds so a sync of many
// messages reads them once rather than once per message.
const SENDER_ADDRESS_TTL_MS = 30_000;
const senderAddressCache = new Map<string, { at: number; rows: Array<{ email: string | null; reply_to_email: string | null }> }>();

async function loadWorkspaceSenderAddresses(admin: any, workspaceId: string) {
  const hit = senderAddressCache.get(workspaceId);
  if (hit && Date.now() - hit.at < SENDER_ADDRESS_TTL_MS) return hit.rows;
  const { data, error } = await admin
    .from('email_accounts')
    .select('email, reply_to_email')
    .eq('workspace_id', workspaceId);
  const rows = data || [];
  if (!error) senderAddressCache.set(workspaceId, { at: Date.now(), rows });
  return rows;
}

/** Test hook: forget cached sender addresses. */
export function __resetSenderAddressCacheForTests() {
  senderAddressCache.clear();
}

/**
 * Finds a matching campaign_lead row in the workspace for incoming message headers.
 * Priority: 1) In-Reply-To / References Message-ID, 2) Thread-ID, 3) Normalized Subject + Prospect Email, 4) Bounce snippet email.
 */
export async function findMatchingSupabaseLead(
  admin: any,
  workspaceId: string,
  options: {
    fromEmail: string;
    subject?: string | null;
    inReplyTo?: string | null;
    references?: string | null;
    threadId?: string | null;
    snippet?: string | null;
    recipientHint?: string | null;
    bodyText?: string | null;
    isBounce?: boolean;
    /** Inbox that received the message; a campaign that emailed the lead from it is preferred. */
    receivingAccountId?: string | null;
  }
) {
  const { fromEmail, subject, inReplyTo, references, threadId, snippet, recipientHint, bodyText } = options;

  // 1. Match by RFC Message-ID headers: In-Reply-To first, then References newest
  // first (capped at 20). One query for all of them instead of one per header.
  const headerIds: string[] = [];
  const pushId = (v: string) => {
    const t = v.trim();
    if (t && !headerIds.includes(t)) headerIds.push(t);
  };
  if (inReplyTo) pushId(inReplyTo);
  if (references) {
    for (const token of references.split(/\s+/).filter(Boolean).slice(-20).reverse()) pushId(token);
  }
  if (headerIds.length > 0) {
    const list = headerIds.map(quotePostgrestValue).join(',');
    const { data: matchedRows } = await admin
      .from('campaign_leads')
      .select('*, leads(*), campaigns(*)')
      .eq('workspace_id', workspaceId)
      .or(`root_message_id.in.(${list}),last_message_id.in.(${list})`)
      .limit(50);
    if (matchedRows && matchedRows.length > 0) {
      for (const id of headerIds) {
        const hit = matchedRows.find((r: any) => r.root_message_id === id || r.last_message_id === id);
        if (hit) return hit;
      }
      return matchedRows[0];
    }
  }

  // 2. Match by Gmail threadId
  if (threadId) {
    const { data: matched } = await admin
      .from('campaign_leads')
      .select('*, leads(*), campaigns(*)')
      .eq('workspace_id', workspaceId)
      .eq('thread_id', threadId)
      .limit(1);

    if (matched && matched.length > 0) return matched[0];
  }

  // 3. Match by sender email. Only campaigns that have actually emailed this lead
  // count, so a reply can't stop a campaign that never reached them (it stays
  // unassigned in the Unibox instead). Prefers the same subject, then the inbox
  // that received it, then the most recent send.
  if (fromEmail) {
    const matched = await findContactedCampaignLeadByEmail(admin, workspaceId, fromEmail, {
      subject,
      receivingAccountId: options.receivingAccountId,
    });
    if (matched) return matched;
  }

  // 4. ONLY for DSN bounce notices, extract recipient from DSN Recipient hint, bodyText, or snippet.
  // Never scan non-bounce bodies/snippets so alerts or forwards mentioning a lead address cannot false-match.
  const bounceScanText = options.isBounce
    ? [recipientHint || '', bodyText || '', snippet || ''].filter(Boolean).join('\n')
    : '';

  if (bounceScanText) {
    const emailMatches = bounceScanText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
    if (emailMatches && emailMatches.length > 0) {
      // A bounce notice can quote many addresses; check each distinct one once, at most 10.
      const distinct = Array.from(new Set(emailMatches.map((e) => e.toLowerCase().trim()))).slice(0, 10);
      for (const clean of distinct) {
        const matched = await findContactedCampaignLeadByEmail(admin, workspaceId, clean, {
          receivingAccountId: options.receivingAccountId,
        });
        if (matched) return matched;
      }
    }
  }

  return null;
}

/**
 * Confidence the background triage needs before it moves a lead's CRM stage.
 * An open, reversible stage (interested, question, meeting booked, out of
 * office) moves from 0.5: short replies like "What are your pricing tiers?"
 * score 0.5 to 0.7 and were left as "lead". A closing stage keeps 0.7.
 */
export function presyncCrmMinConfidence(nextStatus: string | null | undefined): number {
  const s = String(nextStatus || '').toLowerCase().trim();
  return ['interested', 'question', 'meeting_booked', 'out_of_office'].includes(s) ? 0.5 : 0.7;
}

const CRM_STATUS_RANK: Record<string, number> = {
  lead: 10,
  out_of_office: 20,
  question: 30,
  objection: 30,
  interested: 50,
  meeting_booked: 60,
  meeting_completed: 70,
  won: 80,
  not_interested: 90,
  wrong_person: 95,
  unsubscribe: 100,
};

/**
 * Non-downgrading CRM status progression rule:
 * - Never downgrades `won`, `meeting_completed`, `meeting_booked`, `interested`,
 *   `not_interested`, `wrong_person`, or `unsubscribe` back to `lead`/`out_of_office`.
 * - Terminal opt-outs (`unsubscribe`, `wrong_person`, `not_interested`) can override
 *   earlier open funnel stages (except `won` unless `unsubscribe`/`wrong_person`).
 */
export function resolveNextCrmStatus(
  currentStatus: string | null | undefined,
  nextStatus: string | null | undefined
): string {
  const curr = String(currentStatus || 'lead').toLowerCase().trim() || 'lead';
  const next = String(nextStatus || 'lead').toLowerCase().trim() || 'lead';
  if (curr === next) return curr;
  if (curr === 'unsubscribe' || curr === 'wrong_person') return curr;
  if (curr === 'won' && next !== 'unsubscribe' && next !== 'wrong_person') return curr;

  const currRank = CRM_STATUS_RANK[curr] ?? 10;
  const nextRank = CRM_STATUS_RANK[next] ?? 10;
  return nextRank >= currRank ? next : curr;
}

/**
 * For a message that is already stored: the lead/campaign link columns to fill in, only where the
 * stored row has none and this pass matched one. Returns null when nothing needs writing.
 */
export function buildMissingLeadLinkUpdate(
  existing: { campaign_id?: string | null; campaign_lead_id?: string | null; lead_id?: string | null },
  incoming: { campaign_id?: string | null; campaign_lead_id?: string | null; lead_id?: string | null }
): Record<string, string> | null {
  const update: Record<string, string> = {};
  for (const key of ['campaign_id', 'campaign_lead_id', 'lead_id'] as const) {
    if (!existing[key] && incoming[key]) update[key] = incoming[key] as string;
  }
  return Object.keys(update).length ? update : null;
}

/**
 * Ingests a single message into the Supabase messages table and processes
 * reply/bounce state machine transitions.
 */
/**
 * The workspace assistant on autopilot, for a real person's message no Reply Agent took. It queues an
 * answer; when it may not (the limit is reached, only clear cases are answered, or the draft doesn't
 * pass its checks) the draft waits for the team and the person is told the team has their message.
 */
export async function answerByAutopilot(params: {
  admin: any;
  account: any;
  threadKey: string;
  triggerMessageId: string | null;
  matchedLead: any;
  fromEmail: string;
  replyText: string;
  classification: InboundTriageResult;
  settings: Awaited<ReturnType<typeof getWorkspaceAiSettings>>;
}): Promise<void> {
  const { admin, account, threadKey, matchedLead, fromEmail, replyText, classification, settings } = params;
  const workspaceId = account.workspace_id;
  // a teammate took over this person: nothing is written or sent for them
  if (await emailPause(admin, workspaceId, fromEmail)) return;
  const policy = await getEmailReplyPolicy(workspaceId);
  const latestAtStart = await readThreadLatestMessageId(admin, workspaceId, threadKey);

  // Scheduled sends count toward the per-thread cap too, so two quick replies
  // from the prospect can't queue two automatic answers.
  const { count: autoSentCount } = await admin
    .from('ai_reply_drafts')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .eq('thread_key', threadKey)
    .in('status', ['auto_sent', 'scheduled'])
    .neq('model_used', HOLDING_MODEL);

  const mayAnswer =
    policy.answer === 'everyone'
      ? !hasExplicitOptOutPhrase(replyText).matched
      : classification.detected_intent === 'interested' && classification.confidence >= 0.8;
  const canAutopilot = mayAnswer && (autoSentCount || 0) < settings.max_autopilot_replies_per_thread;

  const draft = await generateReplyDraft({
    workspaceId,
    threadKey,
    tone: 'concise',
    triggerMessageId: params.triggerMessageId || undefined,
    triage: classification,
  });

  let blocker = canAutopilot
    ? workspaceAutopilotBlocker({
        inboundBody: replyText,
        draftBody: draft.suggested_body,
        draftModel: (draft as any).draft_model || draft.model_used,
        bookingLink: settings.booking_link,
        leadEmail: matchedLead.leads?.email || fromEmail,
        senderEmail: account.email,
      })
    : 'not_eligible';

  // the same mailbox in another workspace: only one of them sends anything by itself
  const wouldSend = !blocker || Boolean(policy.holdingMessage);
  const mine = !wouldSend || (await mayAnswerAutomatically(admin, { workspaceId, messageKey: params.triggerMessageId }));
  if (!mine && !blocker) blocker = 'answered_by_another_workspace';

  if (!blocker) {
    // Never send instantly: queue it. The scheduled-reply worker re-checks for a
    // human reply, a newer message, an opt-out or the blocklist before it sends.
    const { error: schedErr } = await admin
      .from('ai_reply_drafts')
      .update({ status: 'scheduled', scheduled_send_at: workspaceAutopilotSendAt() })
      .eq('id', draft.id)
      .eq('status', 'pending');
    if (!schedErr) return;
    console.warn('[autopilot] could not schedule draft, leaving it for review:', schedErr.message);
  } else if (blocker !== 'not_eligible') {
    console.info(`[autopilot] kept draft ${draft.id} for review: ${blocker}`);
  }

  if (!mine || !policy.holdingMessage) return;
  const { data: workspace } = await admin.from('workspaces').select('name').eq('id', workspaceId).maybeSingle();
  await sendHoldingReply({
    workspaceId,
    threadKey,
    campaignLeadId: matchedLead.id,
    greeting: resolveLeadGreeting({ firstName: matchedLead.leads?.first_name }),
    signOff: resolveAgentSignOff({ senderDisplayName: account.display_name, workspaceName: (workspace as any)?.name }),
    message: policy.holdingMessage,
    expectedLastMessageId: latestAtStart,
    intent: classification.detected_intent,
    confidence: classification.confidence,
  });
}

export async function processIncomingSupabaseMessage(params: {
  account: any;
  from: string;
  subject: string;
  messageId: string;
  inReplyTo?: string | null;
  references?: string | null;
  threadId?: string | null;
  snippet?: string | null;
  bodyText?: string | null;
  bodyHtml?: string | null;
  headers?: Record<string, string | undefined>;
  receivedAt?: string;
  audienceGateStats?: AudienceGateStats;
  syncStats?: SyncPipelineStats;
}): Promise<{
  type: 'replied' | 'bounced' | 'ignored';
  leadId?: string;
  campaignId?: string;
  reason?: string;
}> {
  const {
    account,
    from,
    subject,
    messageId,
    inReplyTo,
    references,
    threadId,
    snippet,
    bodyText,
    bodyHtml,
    headers,
    receivedAt,
  } = params;

  const admin = createAdminClient();
  const fromEmail = extractCleanEmail(from);

  // Ignore self-sent messages & internal echoes from ANY connected sending account / alias in this workspace
  const wsAccounts = await loadWorkspaceSenderAddresses(admin, account.workspace_id);

  const internalEmails = new Set<string>([account.email.toLowerCase().trim()]);
  if (account.reply_to_email) internalEmails.add(String(account.reply_to_email).toLowerCase().trim());
  for (const row of wsAccounts || []) {
    if (row.email) internalEmails.add(String(row.email).toLowerCase().trim());
    if (row.reply_to_email) internalEmails.add(String(row.reply_to_email).toLowerCase().trim());
  }

  const syncStats = params.syncStats;
  if (syncStats) syncStats.messages_seen++;

  if (fromEmail && (internalEmails.has(fromEmail) || isPlatformSystemMailer(fromEmail))) {
    if (syncStats) {
      syncStats.prefiltered_by_reason.platform_alert =
        (syncStats.prefiltered_by_reason.platform_alert || 0) + 1;
    }
    return { type: 'ignored', reason: 'Self-sent workspace message ignored' };
  }

  const bounceInfo = parseDsnBounceClassification({
    from,
    subject,
    headers,
    snippet: snippet || '',
    bodyText: bodyText || '',
    bodyHtml: bodyHtml || '',
  });
  const isBounce = bounceInfo.isBounce;
  // Account/security notices and no-reply mail are not prospect replies: they
  // get no AI triage, no draft, no suppression and no status change.
  const systemMail = isBounce
    ? null
    : detectSystemMail({ fromEmail, subject, body: bodyText || snippet || '' });
  const isSystemMail = Boolean(systemMail?.isSystem);

  const matchedLead = await findMatchingSupabaseLead(admin, account.workspace_id, {
    fromEmail,
    subject,
    inReplyTo,
    references,
    threadId,
    snippet,
    bodyText,
    recipientHint: bounceInfo.recipientEmail,
    isBounce,
    receivingAccountId: account.id,
  });

  const nowIso = receivedAt || new Date().toISOString();
  const threadKey =
    matchedLead?.root_message_id ||
    threadId ||
    inReplyTo ||
    messageId;

  // Enforce per-inbox sync_scope='campaign_only': skip non-campaign, non-our-thread messages before storing.
  // Cursor still advances in runSupabaseReplySync after the batch completes.
  if (account.sync_scope === 'campaign_only' && !matchedLead) {
    const { count: ourThreadOutCount } = await admin
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', account.workspace_id)
      .eq('thread_key', threadKey)
      .eq('direction', 'outbound');
    if ((ourThreadOutCount || 0) === 0) {
      if (syncStats) syncStats.skipped_sync_scope++;
      return { type: 'ignored', reason: 'Skipped by account sync_scope=campaign_only' };
    }
  }

  // Cap synced inbound message body at 150 KB to prevent database bloat from giant chains
  const MAX_BODY_CHARS = 150 * 1024;
  const TRUNC_MARKER = '\n\n[Truncated — message exceeded 150 KB]';
  const safeBodyHtml =
    bodyHtml && bodyHtml.length > MAX_BODY_CHARS
      ? `${bodyHtml.slice(0, MAX_BODY_CHARS)}${TRUNC_MARKER}`
      : bodyHtml || null;
  const htmlDerivedText =
    !bodyText && bodyHtml
      ? String(bodyHtml)
          .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) =>
            `\n> ${String(inner).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}\n`
          )
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
      : '';
  const rawText = bodyText || htmlDerivedText || snippet || '';
  const safeBodyText =
    rawText.length > MAX_BODY_CHARS ? `${rawText.slice(0, MAX_BODY_CHARS)}${TRUNC_MARKER}` : rawText;

  const minimalHeaders = extractMinimalHeadersSubset(headers);

  // 1. Ingest inbound message into messages store (idempotent upsert)
  let insertedMsgId: string | null = null;
  let existingTriagedAt: string | null = null;
  try {
    const baseMsgRow = {
      workspace_id: account.workspace_id,
      email_account_id: account.id,
      campaign_id: matchedLead?.campaign_id || null,
      campaign_lead_id: matchedLead?.id || null,
      lead_id: matchedLead?.lead_id || null,
      thread_key: threadKey,
      direction: 'inbound',
      from_email: fromEmail,
      to_email: account.email,
      subject: subject || 'No Subject',
      body_html: safeBodyHtml,
      body_text: safeBodyText,
      message_id: messageId,
      in_reply_to: inReplyTo || null,
      is_read: false,
      received_at: nowIso,
    };

    // A message we already stored (a sync that saw it again) is not written again: rewriting
    // its whole body on every pass was the project's biggest disk-write cost, and it also
    // marked already-read replies as unread. Only a lead/campaign link found since is added.
    const { data: existingMsg } = await admin
      .from('messages')
      .select('id, triaged_at, campaign_id, campaign_lead_id, lead_id')
      .eq('email_account_id', account.id)
      .eq('message_id', messageId)
      .maybeSingle();

    if (existingMsg?.id) {
      const linkUpdate = buildMissingLeadLinkUpdate(existingMsg, baseMsgRow);
      if (linkUpdate) {
        await admin.from('messages').update(linkUpdate).eq('id', existingMsg.id);
      }
      insertedMsgId = existingMsg.id;
      existingTriagedAt = existingMsg.triaged_at || null;
      if (syncStats) syncStats.ingested++;
    }

    let { data: upsertedMsg, error: msgUpsertErr } = existingMsg?.id
      ? { data: null as any, error: null as any }
      : await admin
      .from('messages')
      .upsert(
        {
          ...baseMsgRow,
          headers_json: minimalHeaders,
        },
        { onConflict: 'email_account_id,message_id' }
      )
      .select('id, triaged_at')
      .maybeSingle();

    if (
      msgUpsertErr &&
      (msgUpsertErr.code === '42703' ||
        msgUpsertErr.code === 'PGRST204' ||
        /headers_json/i.test(msgUpsertErr.message || ''))
    ) {
      const retry = await admin
        .from('messages')
        .upsert(baseMsgRow, { onConflict: 'email_account_id,message_id' })
        .select('id, triaged_at')
        .maybeSingle();
      upsertedMsg = retry.data;
    }

    if (!existingMsg?.id) {
      insertedMsgId = upsertedMsg?.id || null;
      existingTriagedAt = upsertedMsg?.triaged_at || null;
      if (syncStats && insertedMsgId) syncStats.ingested++;
    }
  } catch (msgErr) {
    console.error('Failed to upsert inbound message into messages table:', msgErr);
  }

  if (!matchedLead) {
    // Zero-LLM machine-mail prefilter for non-campaign inbound messages
    const prefilterReason = detectMachineMailPrefilterReason({
      fromEmail,
      subject,
      headers: minimalHeaders,
      isBounce,
      isPlatformAlert: isPlatformSystemMailer(fromEmail),
    });
    if (prefilterReason) {
      if (syncStats) {
        syncStats.prefiltered_by_reason[prefilterReason] =
          (syncStats.prefiltered_by_reason[prefilterReason] || 0) + 1;
      }
      if (insertedMsgId) {
        await admin
          .from('messages')
          .update({
            ai_triage_status: 'prefiltered_machine',
            ai_triage_reason: prefilterReason,
          })
          .eq('id', insertedMsgId);
      }
      return { type: 'ignored', reason: `prefiltered_machine:${prefilterReason}` };
    }

    // Check if an active `lead_base` reply agent covers this sender without a campaign
    const { data: leadBaseRow } = fromEmail
      ? await admin
          .from('leads')
          .select('id, email, first_name, last_name, company')
          .eq('workspace_id', account.workspace_id)
          .ilike('email', escapeLikePattern(fromEmail))
          .limit(1)
          .maybeSingle()
      : { data: null };

    // Someone on the lead list writing outside an email campaign has still answered: their
    // WhatsApp follow-ups stop.
    if (
      leadBaseRow &&
      !isBounce &&
      !isSystemMail &&
      !detectRfcAutoReply({ fromEmail, subject, body: bodyText || snippet || '', headers }) &&
      !detectOooText({ subject, body: bodyText || snippet || '' })
    ) {
      await noteContactEvent(clientStore(admin), {
        workspaceId: account.workspace_id,
        channel: 'email',
        kind: 'reply',
        email: leadBaseRow.email || fromEmail,
        leadId: leadBaseRow.id,
        at: nowIso,
        key: messageId,
      });
    }

    // their email belongs to that lead, so Unibox and the send-time checks know who wrote
    if (leadBaseRow && insertedMsgId && !isBounce && !isSystemMail) {
      await admin.from('messages').update({ lead_id: leadBaseRow.id }).eq('id', insertedMsgId);
    }

    const leadBaseAgent = leadBaseRow
      ? await findMatchingReplyAgent(account.workspace_id, null)
      : null;

    if (leadBaseRow && leadBaseAgent && !isBounce && !isSystemMail) {
      const { count: outCount } = await admin
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', account.workspace_id)
        .eq('thread_key', threadKey)
        .eq('direction', 'outbound');

      const lbRes = await executeReplyAgentForInbound({
        workspaceId: account.workspace_id,
        campaignId: null,
        campaignName: null,
        campaignLeadId: null,
        leadId: leadBaseRow.id,
        prospectEmail: leadBaseRow.email || fromEmail,
        prospectName: [leadBaseRow.first_name, leadBaseRow.last_name].filter(Boolean).join(' ') || null,
        companyName: leadBaseRow.company || null,
        threadKey,
        messageKey: insertedMsgId || messageId,
        preferredAccountId: account.id,
        subject,
        inboundBody: safeBodyText || snippet || '',
        headers,
        inboundReceivedAt: nowIso,
        leadBaseRecord: leadBaseRow,
        threadHasWorkspaceOutbound: (outCount || 0) > 0,
        audienceGateStats: params.audienceGateStats,
      });

      if (lbRes.handled) {
        if (syncStats) syncStats.drafted++;
        return {
          type: 'replied',
          leadId: leadBaseRow.id,
          reason: 'Lead-base reply processed by AI Reply Agent',
        };
      }
      return {
        type: 'ignored',
        reason: lbRes.blockedReason || 'outside_audience:not_in_lead_base',
      };
    }

    const blockReason = 'outside_audience:not_campaign_lead';
    if (insertedMsgId) {
      await admin
        .from('messages')
        .update({
          ai_triage_status: 'outside_audience',
          ai_triage_reason: blockReason,
        })
        .eq('id', insertedMsgId);
    }
    recordAudienceGateStat(params.audienceGateStats, {
      allowed: false,
      reason: blockReason,
    });
    return { type: 'ignored', reason: 'No matching outreach lead found' };
  }

  const campaign = matchedLead.campaigns;

  // Universal Background Pre-Sync (Slice 27A):
  // Credit-safe invariant: triage inbound emails linked to ANY workspace campaign
  // (active, paused, or completed) that have not already been triaged (`triaged_at IS NULL`),
  // while excluding purely organic / non-campaign emails.
  let preSyncTriage: Awaited<ReturnType<typeof classifyUniboxMessage>> | null = null;
  if (!isBounce && !isSystemMail && insertedMsgId && !existingTriagedAt && matchedLead.campaign_id) {
    try {
      preSyncTriage = await classifyUniboxMessage({
        workspaceId: account.workspace_id,
        fromEmail,
        prospectEmail: matchedLead.leads?.email || fromEmail,
        subject,
        body: safeBodyText || snippet || subject || '',
      });
      if (syncStats) syncStats.llm_classified++;
      const triagedNowIso = new Date().toISOString();
      await admin
        .from('messages')
        .update({
          detected_intent: preSyncTriage.crm_intent,
          ai_confidence: preSyncTriage.confidence,
          urgency_score: preSyncTriage.urgency_score,
          classifier_model: preSyncTriage.classifier_model,
          triaged_at: triagedNowIso,
        })
        .eq('id', insertedMsgId);

      const resolvedPreSyncCrm = resolveNextCrmStatus(
        matchedLead.crm_status,
        preSyncTriage.legacy_crm_status
      );
      if (
        preSyncTriage.legacy_crm_status !== 'unsubscribe' &&
        resolvedPreSyncCrm !== matchedLead.crm_status &&
        preSyncTriage.confidence >= presyncCrmMinConfidence(preSyncTriage.legacy_crm_status)
      ) {
        await admin
          .from('campaign_leads')
          .update({
            crm_status: resolvedPreSyncCrm,
            updated_at: triagedNowIso,
          })
          .eq('id', matchedLead.id);
        matchedLead.crm_status = resolvedPreSyncCrm;
      }
    } catch (preSyncErr) {
      console.warn('[reply-sync] Pre-sync triage skipped:', preSyncErr);
    }
  }

  // 2. Handle BOUNCE (Hard 5.x.x vs Soft 4.x.x DSN classification)
  if (isBounce) {
    // Label the notice so it doesn't sit in the Unibox as an unsorted reply.
    if (insertedMsgId && !existingTriagedAt) {
      await admin
        .from('messages')
        .update({
          detected_intent: 'newsletter_or_system',
          ai_confidence: 0.99,
          classifier_model: 'heuristic',
          triaged_at: nowIso,
          ai_triage_reason: 'Delivery failure notice',
        })
        .eq('id', insertedMsgId);
    }
    if (bounceInfo.severity === 'soft') {
      const softMsg = sanitizeTransportError(bounceInfo.reason || 'Soft bounce (4.x.x deferred)');
      await admin
        .from('campaign_leads')
        .update({
          last_error: softMsg,
          last_dispatch_error: softMsg,
          bounce_type: 'soft',
          bounce_reason: bounceInfo.bounceReason || 'other',
          smtp_code: bounceInfo.statusCode || null,
          updated_at: nowIso,
        })
        .eq('id', matchedLead.id);

      await recordCampaignBounceEvent({
        workspaceId: account.workspace_id,
        campaignId: matchedLead.campaign_id,
        campaignLeadId: matchedLead.id,
        leadId: matchedLead.lead_id,
        emailAccountId: account.id,
        leadEmail: matchedLead.leads?.email || bounceInfo.recipientEmail || fromEmail,
        senderEmail: account.email,
        stepOrder: matchedLead.current_step_order || 1,
        bounceType: 'soft',
        bounceReason: bounceInfo.bounceReason || 'other',
        smtpCode: bounceInfo.statusCode || null,
        detail: softMsg,
        occurredAt: nowIso,
      });

      return {
        type: 'ignored',
        leadId: matchedLead.id,
        campaignId: matchedLead.campaign_id,
        reason: softMsg,
      };
    }

    if (matchedLead.status === 'bounced') {
      return { type: 'ignored', reason: 'Lead already marked bounced' };
    }

    const leadEmail = matchedLead.leads?.email || bounceInfo.recipientEmail || fromEmail;
    try {
      await recordHardBounceAndEnforceKillSwitch({
        workspaceId: account.workspace_id,
        campaignId: matchedLead.campaign_id,
        campaignLeadId: matchedLead.id,
        leadId: matchedLead.lead_id,
        leadEmail,
        emailAccountId: account.id,
        senderEmail: account.email,
        stepOrder: matchedLead.current_step_order || 1,
        smtpCode: bounceInfo.statusCode || null,
        bounceReason: bounceInfo.bounceReason || null,
        bounceType: 'hard',
        reason: bounceInfo.reason || snippet || 'Delivery Status Notification (Hard Bounce)',
        nowIso,
      });
    } catch (bgErr) {
      console.warn('Hard bounce kill-switch handling error:', bgErr);
    }

    return {
      type: 'bounced',
      leadId: matchedLead.id,
      campaignId: matchedLead.campaign_id,
      reason: bounceInfo.reason || 'DSN Hard Bounce recorded',
    };
  }

  // 2b. System notice (account/security alert, no-reply notification): keep it
  // in the Unibox, label it, and stop here.
  if (isSystemMail) {
    if (insertedMsgId) {
      await admin
        .from('messages')
        .update({
          detected_intent: 'newsletter_or_system',
          ai_confidence: 0.99,
          classifier_model: 'heuristic',
          triaged_at: nowIso,
          ai_triage_reason: systemMail?.reason || 'System notice',
        })
        .eq('id', insertedMsgId);
    }
    if (syncStats) {
      syncStats.prefiltered_by_reason.system_notice =
        (syncStats.prefiltered_by_reason.system_notice || 0) + 1;
    }
    return {
      type: 'ignored',
      leadId: matchedLead.id,
      campaignId: matchedLead.campaign_id,
      reason: systemMail?.reason || 'System notice',
    };
  }

  // 3. Handle REPLY (Evaluate RFC/OOO auto-reply BEFORE generic stop_on_reply)
  const isHeaderAutoReply = detectRfcAutoReply({
    fromEmail,
    subject,
    body: bodyText || snippet || '',
    headers,
  });
  const isOooText = detectOooText({
    subject,
    body: bodyText || snippet || '',
    detectedIntent: preSyncTriage?.crm_intent || null,
  });
  const isAutoReplyDetected =
    isHeaderAutoReply ||
    isOooText ||
    (preSyncTriage?.is_auto_reply_prob ?? 0) >= 0.75;

  // A person writing back after their own auto-reply is the lead's first real reply.
  const isAlreadyReplied =
    matchedLead.status === 'replied' || (matchedLead.status === 'auto_replied' && isAutoReplyDetected);

  // Duplicate provider message-id that was already triaged & processed: skip without re-running AI/alerts.
  if (existingTriagedAt && isAlreadyReplied) {
    return { type: 'ignored', reason: 'Reply already tracked' };
  }

  // One-time campaign transition & webhook on first reply (subsequent replies keep status='replied'
  // while still running triage, alerts, and Reply Agent per new inbound message).
  if (!isAlreadyReplied) {
    const shouldStop = campaign ? campaign.stop_on_reply !== false : true;

    if (isAutoReplyDetected) {
      if (campaign?.stop_on_auto_reply === true) {
        await admin
          .from('campaign_leads')
          .update({
            status: 'auto_replied',
            replied_at: nowIso,
            dispatch_lock_until: null,
            next_send_at: null,
            updated_at: nowIso,
          })
          .eq('id', matchedLead.id);
      }
      // When stop_on_auto_reply === false, preserve pending status & next_send_at so sequence continues cleanly
    } else {
      // An opt-out stays an opt-out: only the reply time is added.
      // "Stop on reply" off: the lead keeps its place in the sequence. The dispatcher only sends
      // to 'pending' leads, so marking it 'replied' here would stop the follow-ups anyway.
      const keepStatus =
        matchedLead.status === 'unsubscribed' ||
        (!shouldStop && ['pending', 'queued'].includes(matchedLead.status));
      await admin
        .from('campaign_leads')
        .update(
          keepStatus
            ? { replied_at: matchedLead.replied_at || nowIso, updated_at: nowIso }
            : {
                status: 'replied',
                replied_at: nowIso,
                dispatch_lock_until: null,
                next_send_at: null,
                updated_at: nowIso,
              }
        )
        .eq('id', matchedLead.id);
    }

    // Fire email.replied webhook non-blocking (once per lead: a lead that keeps its sequence
    // running after a reply already has replied_at from the first one)
    const alreadyReported = Boolean(matchedLead.replied_at) && matchedLead.status !== 'auto_replied';
    if (!alreadyReported) dispatchWebhookNonBlocking(account.workspace_id, 'email.replied', {
      campaign_lead_id: matchedLead.id,
      campaign_id: matchedLead.campaign_id,
      lead_email: matchedLead.leads?.email || fromEmail,
      from_email: fromEmail,
      subject,
      snippet: snippet || (bodyText || '').substring(0, 200),
      message_id: messageId,
      thread_key: threadKey,
      timestamp: Date.now(),
    });
  }

  // Recorded for every channel: their other email and WhatsApp campaigns stop too.
  if (!isAutoReplyDetected) {
    await noteContactEvent(clientStore(admin), {
      workspaceId: account.workspace_id,
      channel: 'email',
      kind: 'reply',
      email: matchedLead.leads?.email || fromEmail,
      leadId: matchedLead.lead_id,
      campaignId: matchedLead.campaign_id,
      campaignLeadId: matchedLead.id,
      at: nowIso,
      key: messageId,
    });
  }

  {

    // 3b. Catch-up backlog guard: ingest into Unibox & stop_on_reply, but NEVER trigger AI/alerts for old backlog
    const maxAgeHours = getReplyAutomationMaxAgeHours();
    if (isInboundMessageBacklog(receivedAt, maxAgeHours)) {
      if (insertedMsgId) {
        const { error: markErr } = await admin
          .from('messages')
          .update({
            ai_triage_status: 'backlog',
            ai_triage_reason: `exceeded_max_age_hours:${maxAgeHours}`,
          })
          .eq('id', insertedMsgId);
        if (markErr && markErr.code !== '42703') {
          logger.warn({
            service: 'reply_sync',
            action: 'backlog_mark_error',
            message_id: insertedMsgId,
            error: markErr.message,
          });
        }
      }
      logger.info({
        service: 'reply_sync',
        action: 'backlog_guard_skipped',
        workspace_id: account.workspace_id,
        account_id: account.id,
        message_id: insertedMsgId || messageId,
        received_at: receivedAt,
        max_age_hours: maxAgeHours,
      });
      return {
        type: 'replied',
        leadId: matchedLead.id,
        campaignId: matchedLead.campaign_id,
        reason: 'backlog_exceeded_max_age_hours',
      };
    }

    // A new reply that says they're interested opens their deal (lib/crm/auto-deal.ts). Old mail
    // caught up on a first sync returned above, so it never fills the CRM.
    if (
      !existingTriagedAt &&
      !isAutoReplyDetected &&
      preSyncTriage &&
      (preSyncTriage.crm_intent === 'interested' || preSyncTriage.crm_intent === 'meeting_booked') &&
      preSyncTriage.confidence >= presyncCrmMinConfidence(preSyncTriage.crm_intent)
    ) {
      await dealFromReply(clientStore(admin), {
        workspaceId: account.workspace_id,
        channel: 'email',
        status: preSyncTriage.crm_intent,
        leadId: matchedLead.lead_id,
        email: matchedLead.leads?.email || fromEmail,
        campaignLeadId: matchedLead.id,
        threadKey,
      });
    }

    // 4. Stage 1 & Stage 2 Two-Stage Inbound Triage
    let detectedIntentForSubseq: string | null = null;
    let aiSummaryForNotif: string | null = null;
    try {
      const aiSettings = await getWorkspaceAiSettings(account.workspace_id);
      if (aiSettings.auto_classify_enabled) {
        const { data: lastOut } = await admin
          .from('messages')
          .select('subject, body_text')
          .eq('workspace_id', account.workspace_id)
          .eq('thread_key', threadKey)
          .eq('direction', 'outbound')
          .order('received_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        const lastOutboundTouch = lastOut
          ? `${lastOut.subject ? `Subject: ${lastOut.subject}\n` : ''}${lastOut.body_text || ''}`
          : null;

        const classification = preSyncTriage
          ? agentTriageFrom(preSyncTriage)
          : await classifyInboundReply({
              workspaceId: account.workspace_id,
              inboundBody: bodyText || snippet || subject || '',
              subject,
              fromEmail,
              lastOutboundTouch,
              prospectEmail: matchedLead.leads?.email || fromEmail,
            });
        if (classification.confidence_score >= aiSettings.classify_confidence_threshold) {
          detectedIntentForSubseq = classification.detected_intent;
        }
        aiSummaryForNotif = classification.reasoning || null;

        const suppressionRes = await enforceCampaignAutoSuppression({
          workspaceId: account.workspace_id,
          campaignId: matchedLead.campaign_id,
          campaignLeadId: matchedLead.id,
          prospectEmail: matchedLead.leads?.email || fromEmail,
          crmIntent: classification.crm_intent,
          isUnsubscribeIntent: classification.is_unsubscribe_intent,
          confidence: classification.confidence_score,
          inboundBody: bodyText || snippet || '',
          isAutoReplyProb: classification.is_auto_reply_prob,
          isHeaderAutoReply: isHeaderAutoReply || isOooText,
          nowIso,
        });

        if (suppressionRes.needsReview) {
          if (insertedMsgId) {
            await admin
              .from('messages')
              .update({
                ai_triage_status: 'needs_review',
                ai_triage_reason: suppressionRes.reviewReason || 'unsubscribe_needs_review',
              })
              .eq('id', insertedMsgId);
          }

          const machineGenerated = isMachineGeneratedInbound({
            fromEmail,
            subject,
            body: bodyText || snippet || '',
            headers,
            isAutoReplyProb: classification.is_auto_reply_prob,
            isBounce,
          });

          if (!machineGenerated) {
            await executeReplyAgentForInbound({
              workspaceId: account.workspace_id,
              campaignId: matchedLead.campaign_id,
              campaignName: campaign?.name || null,
              campaignLeadId: matchedLead.id,
              leadId: matchedLead.lead_id,
              prospectEmail: matchedLead.leads?.email || fromEmail,
              prospectName: [matchedLead.leads?.first_name, matchedLead.leads?.last_name]
                .filter(Boolean)
                .join(' '),
              companyName: matchedLead.leads?.company || null,
              threadKey,
              messageKey: insertedMsgId || messageId,
              inboundReceivedAt: nowIso,
              preferredAccountId: account.id,
              subject,
              inboundBody: bodyText || snippet || '',
              lastOutboundTouch,
              triage: classification,
              priorCrmStatus: matchedLead.crm_status,
              campaignLeadStatus: matchedLead.status,
              headers,
            }).catch(() => {});

            await evaluateAndNotifyInboundReply({
              workspaceId: account.workspace_id,
              messageKey: insertedMsgId || messageId,
              preferredAccountId: account.id,
              campaignId: matchedLead.campaign_id,
              campaignName: campaign?.name || null,
              prospectName: [matchedLead.leads?.first_name, matchedLead.leads?.last_name].filter(Boolean).join(' '),
              prospectEmail: matchedLead.leads?.email || fromEmail,
              detectedIntent: matchedLead.crm_status || 'lead',
              aiSummary: `Needs review: ${suppressionRes.reviewReason || 'ambiguous opt-out'}`,
              snippet: snippet || bodyText || subject || '',
              subject,
              headers,
              threadKey,
            }).catch(() => {});
          }

          return {
            type: 'replied',
            leadId: matchedLead.id,
            campaignId: matchedLead.campaign_id,
            reason: `Unsubscribe held for human review (${suppressionRes.reviewReason})`,
          };
        }

        // HARD UNSUBSCRIBE & CAMPAIGN AUTO-SUPPRESSION RULE (unsubscribe, wrong_person, etc.)
        if (suppressionRes.suppressed) {
          const finalCrmStatus = suppressionRes.matchedStatus || 'unsubscribe';
          detectedIntentForSubseq = finalCrmStatus;

          dispatchWebhookNonBlocking(account.workspace_id, 'lead.status_changed', {
            campaign_lead_id: matchedLead.id,
            campaign_id: matchedLead.campaign_id,
            crm_status: finalCrmStatus,
            previous_status: matchedLead.crm_status,
            confidence: classification.confidence_score,
          });

          // Log skipped run on Reply Agent if assigned, without calling Stage 2 LLM
          await executeReplyAgentForInbound({
            workspaceId: account.workspace_id,
            campaignId: matchedLead.campaign_id,
            campaignName: campaign?.name || null,
            campaignLeadId: matchedLead.id,
            leadId: matchedLead.lead_id,
            prospectEmail: matchedLead.leads?.email || fromEmail,
            prospectName: [matchedLead.leads?.first_name, matchedLead.leads?.last_name]
              .filter(Boolean)
              .join(' '),
            companyName: matchedLead.leads?.company || null,
            threadKey,
            messageKey: insertedMsgId || messageId,
            inboundReceivedAt: nowIso,
            preferredAccountId: account.id,
            subject,
            inboundBody: bodyText || snippet || '',
            lastOutboundTouch,
            triage: classification,
          }).catch(() => {});

          await evaluateAndNotifyInboundReply({
            workspaceId: account.workspace_id,
            messageKey: insertedMsgId || messageId,
            preferredAccountId: account.id,
            campaignId: matchedLead.campaign_id,
            campaignName: campaign?.name || null,
            prospectName: [matchedLead.leads?.first_name, matchedLead.leads?.last_name].filter(Boolean).join(' '),
            prospectEmail: matchedLead.leads?.email || fromEmail,
            detectedIntent: finalCrmStatus === 'wrong_person' ? 'wrong_person' : 'not_interested',
            aiSummary: classification.reasoning || null,
            snippet: snippet || bodyText || subject || '',
            subject,
            headers,
            threadKey,
          }).catch(() => {});

          // Invariant: NEVER draft or auto-send a reply when suppressed by auto-suppression rules
          return {
            type: 'replied',
            leadId: matchedLead.id,
            campaignId: matchedLead.campaign_id,
            reason: `Auto-suppressed (${finalCrmStatus}) by gemini-decision-1 rules`,
          };
        }

        // AUTO-CRM STATUS UPDATE (for non-suppressed intents, non-downgrading):
        const rawNextCrm =
          classification.crm_intent === 'wrong_person'
            ? 'wrong_person'
            : classification.detected_intent;
        const crmToPersist = resolveNextCrmStatus(matchedLead.crm_status, rawNextCrm);
        if (
          classification.confidence_score >= aiSettings.classify_confidence_threshold &&
          crmToPersist !== matchedLead.crm_status
        ) {
          await admin
            .from('campaign_leads')
            .update({
              crm_status: crmToPersist,
              updated_at: nowIso,
            })
            .eq('id', matchedLead.id);

          dispatchWebhookNonBlocking(account.workspace_id, 'lead.status_changed', {
            campaign_lead_id: matchedLead.id,
            campaign_id: matchedLead.campaign_id,
            crm_status: crmToPersist,
            previous_status: matchedLead.crm_status,
            confidence: classification.confidence_score,
          });
          matchedLead.crm_status = crmToPersist;
        }

        // 4a. Custom AI Reply Agent (passes Stage 1 triage directly)
        const customAgentRes = await executeReplyAgentForInbound({
          workspaceId: account.workspace_id,
          campaignId: matchedLead.campaign_id,
          campaignName: campaign?.name || null,
          campaignLeadId: matchedLead.id,
          leadId: matchedLead.lead_id,
          prospectEmail: matchedLead.leads?.email || fromEmail,
          prospectName: [matchedLead.leads?.first_name, matchedLead.leads?.last_name]
            .filter(Boolean)
            .join(' '),
          companyName: matchedLead.leads?.company || null,
          threadKey,
          messageKey: insertedMsgId || messageId,
          inboundReceivedAt: nowIso,
          preferredAccountId: account.id,
          subject,
          inboundBody: bodyText || snippet || '',
          lastOutboundTouch,
          detectedIntent: classification.detected_intent,
          isUnsubscribeIntent: classification.is_unsubscribe_intent,
          triage: classification,
          priorCrmStatus: matchedLead.crm_status,
          campaignLeadStatus: matchedLead.status,
          audienceGateStats: params.audienceGateStats,
        });
        if (customAgentRes.handled && syncStats) {
          syncStats.drafted++;
        }

        // Stage 2 Conditional Gate for Workspace AI Copilot fallback:
        // a Reply Agent whose own rules leave this message out (excluded domain, skipped status, its
        // daily cap) has decided: the general assistant doesn't answer in its place
        const replyText = bodyText || snippet || '';
        const isActionableForDraft =
          !customAgentRes.blockedReason &&
          ['interested', 'meeting_booked', 'question', 'objection', 'lead'].includes(
            classification.crm_intent
          ) &&
          classification.is_auto_reply_prob < 0.75 &&
          !classification.is_unsubscribe_intent &&
          !isHeaderAutoReply &&
          !isOooText &&
          // "ok thanks" that closes the conversation needs no answer
          !isClosingAck(cleanMessageForPrompt(replyText, 600), cleanMessageForPrompt(lastOut?.body_text, 4000));

        if (!customAgentRes.handled && isActionableForDraft && aiSettings.auto_reply_mode === 'draft_only') {
          await generateReplyDraft({
            workspaceId: account.workspace_id,
            threadKey,
            tone: 'concise',
            triggerMessageId: insertedMsgId || undefined,
            triage: classification,
          });
        } else if (!customAgentRes.handled && isActionableForDraft && aiSettings.auto_reply_mode === 'autopilot') {
          await answerByAutopilot({
            admin,
            account,
            threadKey,
            triggerMessageId: insertedMsgId,
            matchedLead,
            fromEmail,
            replyText,
            classification,
            settings: aiSettings,
          });
        }
      } else if (
        !isHeaderAutoReply &&
        !isOooText &&
        hasExplicitOptOutPhrase(bodyText || snippet || '').matched
      ) {
        // AI triage is off for this workspace, but an explicit "unsubscribe / remove me"
        // reply must still be honoured: suppress the lead and add them to the blocklist.
        await enforceCampaignAutoSuppression({
          workspaceId: account.workspace_id,
          campaignId: matchedLead.campaign_id,
          campaignLeadId: matchedLead.id,
          prospectEmail: matchedLead.leads?.email || fromEmail,
          crmIntent: 'unsubscribe',
          isUnsubscribeIntent: true,
          confidence: 1,
          inboundBody: bodyText || snippet || '',
          isHeaderAutoReply: false,
          nowIso,
        });
      }
    } catch (aiErr) {
      console.error('Error during AI auto-triage in reply sync:', aiErr);
    }

    // 4b. Dispatch configurable reply email notifications (Positive / Negative / OOO / All)
    try {
      await evaluateAndNotifyInboundReply({
        workspaceId: account.workspace_id,
        messageKey: insertedMsgId || messageId,
        preferredAccountId: account.id,
        campaignId: matchedLead.campaign_id,
        campaignName: campaign?.name || null,
        prospectName: [matchedLead.leads?.first_name, matchedLead.leads?.last_name].filter(Boolean).join(' '),
        prospectEmail: matchedLead.leads?.email || fromEmail,
        detectedIntent: detectedIntentForSubseq || matchedLead.crm_status,
        aiSummary: aiSummaryForNotif,
        snippet: snippet || bodyText || subject || '',
        subject,
        headers,
        threadKey,
      });
    } catch (notifErr: any) {
      console.warn('[reply-sync] Notification dispatch non-fatal error:', notifErr?.message);
    }

    // 5. Evaluate Campaign Subsequences (Keyword, CRM Status, OOO Auto-Resume)
    try {
      await evaluateAndEnrollSubsequences({
        workspaceId: account.workspace_id,
        campaignId: matchedLead.campaign_id,
        campaignLeadId: matchedLead.id,
        crmStatus: detectedIntentForSubseq || matchedLead.crm_status,
        // their words only: a keyword in our own quoted email is not their answer
        inboundText: `${subject || ''}\n${withoutQuotedHistory(bodyText || snippet || '')}`,
      });
    } catch (subErr: any) {
      console.warn('[reply-sync] Subsequence evaluation non-fatal error:', subErr?.message);
    }

    return {
      type: 'replied',
      leadId: matchedLead.id,
      campaignId: matchedLead.campaign_id,
      reason: 'Prospect reply recorded and AI auto-triaged',
    };
  }

  return { type: 'ignored', reason: 'Reply already tracked' };
}

/**
 * Main synchronization pass across connected inboxes.
 */
export async function runSupabaseReplySync(options?: {
  workspaceId?: string;
  accountId?: string;
  limitPerAccount?: number;
  perAccountTimeoutMs?: number;
  concurrency?: number;
  maxAccounts?: number;
  deadlineMs?: number;
  ignoreBackoff?: boolean;
}): Promise<SupabaseSyncResult> {
  const globalObj = globalThis as any;
  if (globalObj[GLOBAL_SYNC_LOCK_KEY]) {
    return {
      success: false,
      syncedAccounts: 0,
      repliesFound: 0,
      bouncesFound: 0,
      autoPausedCampaigns: [],
      details: [{ error: 'Sync already running' }],
    };
  }

  globalObj[GLOBAL_SYNC_LOCK_KEY] = true;
  await recordWorkerStart('reply_sync_worker');
  const admin = createAdminClient();
  let syncError: string | null = null;
  let totalProcessed = 0;
  const syncStats = createSyncPipelineStats();

  try {
    let query = admin
      .from('email_accounts')
      .select('*')
      .neq('connection_status', 'needs_reconnect')
      .neq('status', 'needs_reconnect');

    if (options?.workspaceId) {
      query = query.eq('workspace_id', options.workspaceId);
    }
    if (options?.accountId) {
      query = query.eq('id', options.accountId);
    }

    const { data: rawAccounts, error: accErr } = await query.order('last_synced_at', {
      ascending: true,
      nullsFirst: true,
    });
    const accounts = selectFairAccountsForSync(rawAccounts || [], {
      maxAccounts: options?.maxAccounts,
      ignoreBackoff: options?.ignoreBackoff || Boolean(options?.accountId),
    });
    if (accErr || accounts.length === 0) {
      return {
        success: true,
        syncedAccounts: 0,
        repliesFound: 0,
        bouncesFound: 0,
        backlogSkipped: 0,
        autoPausedCampaigns: [],
        details: [],
      };
    }

    let repliesFound = 0;
    let bouncesFound = 0;
    let backlogSkipped = 0;
    let timedOutBudget = false;
    let syncedAccountsCount = 0;
    const autoPausedCampaigns: string[] = [];
    const audienceGateStats = createAudienceGateStats();
    const details: any[] = [];
    const limit = options?.limitPerAccount || 25;
    const perAccountTimeoutMs = options?.perAccountTimeoutMs ?? 20_000;
    const workerCount = Math.max(1, Math.min(options?.concurrency ?? 3, accounts.length));

    const syncOneAccount = async (account: any) => {
      try {
        const internalAccount = buildInternalAccountRecord(account);

        const lastSyncedTs = computeInitialSyncWindowStart(account.last_synced_at, 7);

        let newHistoryId: string | null | undefined = undefined;

        // Read only when a first or catch-up import needs it: on every pass it was the largest download.
        const loadSentThreadIds = async () => {
          const { data: sentThreadRows } = await admin
            .from('messages')
            .select('thread_key')
            .eq('workspace_id', account.workspace_id)
            .eq('direction', 'outbound')
            .order('received_at', { ascending: false })
            .limit(500);
          return new Set<string>((sentThreadRows || []).map((r: any) => String(r.thread_key || '')).filter(Boolean));
        };

        if (internalAccount.auth_type === 'oauth') {
          const syncGmailInbox = async (forceRefresh = false): Promise<void> => {
            if (forceRefresh) {
              await ensureFreshGoogleAccessToken(account, { forceRefresh: true });
            }
            const { gmail } = await getFreshGmailClientForAccount(account);
            const messageIdsSet = new Set<string>();
            let activeHistoryId = account.gmail_history_id as string | null;
            // A cursor left by IMAP sync (the account was reconnected with Google) means
            // nothing to Gmail: start from the time window instead of stalling on it.
            if (
              parseImapUidCursor(activeHistoryId) ||
              parseBackfillCursor(activeHistoryId)?.kind === 'imap'
            ) {
              activeHistoryId = null;
            }
            const parsedBackfill = parseBackfillCursor(activeHistoryId);
            const gmailBackfill = parsedBackfill?.kind === 'gmail' ? parsedBackfill : null;
            const historyCursorToCheck = gmailBackfill
              ? gmailBackfill.targetHistoryId
              : parsedBackfill
              ? null
              : activeHistoryId;

            let latestHistoryIdFromHistory: string | undefined = undefined;
            if (historyCursorToCheck) {
              try {
                let pageToken: string | undefined = undefined;
                let pagesFetched = 0;
                let mailboxHistoryId: string | undefined = undefined;
                const records: GmailHistoryRecord[] = [];
                do {
                  const histRes: any = await gmail.users.history.list({
                    userId: 'me',
                    startHistoryId: historyCursorToCheck,
                    historyTypes: ['messageAdded'],
                    maxResults: 100,
                    pageToken,
                  });
                  if (histRes.data.historyId) mailboxHistoryId = histRes.data.historyId;
                  for (const h of histRes.data.history || []) {
                    const ids = (h.messagesAdded || [])
                      .map((ma: any) => ma.message?.id)
                      .filter(Boolean) as string[];
                    if (h.id) records.push({ id: String(h.id), messageIds: ids });
                  }
                  pageToken = histRes.data.nextPageToken || undefined;
                  pagesFetched++;
                } while (pageToken && pagesFetched < GMAIL_HISTORY_MAX_PAGES);

                // Busy inboxes: take a bounded batch and remember where it stopped, so
                // the next sync picks up the rest instead of jumping past it.
                const batch = selectGmailHistoryBatch(records, {
                  maxMessages: Math.max(limit * 4, 100),
                  moreOnServer: Boolean(pageToken),
                  mailboxHistoryId,
                });
                for (const id of batch.messageIds) messageIdsSet.add(id);
                latestHistoryIdFromHistory = batch.resumeHistoryId || undefined;
                if (!gmailBackfill && batch.resumeHistoryId) newHistoryId = batch.resumeHistoryId;
              } catch (histErr: any) {
                if (classifyTransportError(histErr) === 'oauth_unauthorized_401') {
                  throw histErr;
                }
                console.warn(
                  `Gmail historyId ${historyCursorToCheck} expired or invalid, falling back to timestamp sync:`,
                  histErr.message
                );
                activeHistoryId = null;
                messageIdsSet.clear();
              }
            }

            let oldestFetchedEpochSec: number | null = null;
            if (!activeHistoryId || gmailBackfill) {
              const afterSeconds = gmailBackfill
                ? gmailBackfill.afterEpochSec
                : Math.floor(lastSyncedTs.getTime() / 1000);
              const beforeClause = gmailBackfill ? ` before:${gmailBackfill.beforeEpochSec}` : '';
              const listRes = await gmail.users.messages.list({
                userId: 'me',
                q: `in:inbox after:${afterSeconds}${beforeClause}`,
                maxResults: limit * 2,
              });
              const rawMsgs = (listRes.data.messages || []).filter((m: any) => Boolean(m.id));
              const { selected, hasMore } = prioritizeInitialBatch(rawMsgs, await loadSentThreadIds(), limit);
              for (const m of selected) {
                if (m.id) messageIdsSet.add(m.id);
              }

              let targetHistId = latestHistoryIdFromHistory || gmailBackfill?.targetHistoryId;
              if (!targetHistId) {
                try {
                  const profile = await gmail.users.getProfile({ userId: 'me' });
                  targetHistId = profile.data.historyId || undefined;
                } catch (_) {}
              }

              if ((hasMore || Boolean(listRes.data.nextPageToken)) && targetHistId) {
                const fallbackBefore = gmailBackfill
                  ? Math.max(afterSeconds + 1, gmailBackfill.beforeEpochSec - 1)
                  : Math.floor(Date.now() / 1000);
                newHistoryId = `backfill:${fallbackBefore}:${afterSeconds}:${targetHistId}`;
              } else if (targetHistId) {
                newHistoryId = targetHistId;
              }
            }

            const messageIds = Array.from(messageIdsSet);

            for (const msgId of messageIds) {
              try {
                const detail = await fetchGmailMessage(gmail, msgId);
                // Deleted between the listing and now: nothing to sync.
                if (!detail) continue;

                const headers = detail.data.payload?.headers || [];
                const getHeader = (name: string) =>
                  headers.find((h: any) => h.name?.toLowerCase() === name.toLowerCase())?.value || '';

                const from = getHeader('from');
                const subject = getHeader('subject');
                const messageId = getHeader('message-id') || `<gmail-${msgId}@mail.gmail.com>`;
                const inReplyTo = getHeader('in-reply-to') || null;
                const references = getHeader('references') || null;
                const { text, html } = extractGmailPayloadBodies(detail.data.payload);

                if (detail.data.internalDate) {
                  const msgEpochSec = Math.floor(parseInt(detail.data.internalDate, 10) / 1000);
                  if (
                    Number.isFinite(msgEpochSec) &&
                    (oldestFetchedEpochSec === null || msgEpochSec < oldestFetchedEpochSec)
                  ) {
                    oldestFetchedEpochSec = msgEpochSec;
                  }
                }

                const res = await processIncomingSupabaseMessage({
                  account,
                  from,
                  subject,
                  messageId,
                  inReplyTo,
                  references,
                  threadId: detail.data.threadId || null,
                  snippet: detail.data.snippet || text.substring(0, 200),
                  bodyText: text || detail.data.snippet || '',
                  bodyHtml: html || null,
                  headers: {
                    'auto-submitted': getHeader('auto-submitted'),
                    'precedence': getHeader('precedence'),
                    'x-autoreply': getHeader('x-autoreply'),
                    'x-autorespond': getHeader('x-autorespond'),
                    'list-id': getHeader('list-id'),
                    'list-unsubscribe': getHeader('list-unsubscribe'),
                    'content-type': getHeader('content-type'),
                    'x-failed-recipients': getHeader('x-failed-recipients'),
                  },
                  audienceGateStats,
                  syncStats,
                  receivedAt: detail.data.internalDate
                    ? new Date(parseInt(detail.data.internalDate, 10)).toISOString()
                    : new Date().toISOString(),
                });

                if (res.type === 'replied') repliesFound++;
                if (res.type === 'bounced') bouncesFound++;
                if (res.type !== 'ignored') {
                  details.push({ accountEmail: account.email, ...res });
                }
              } catch (msgErr) {
                // Keep the position and retry on the next sync, but not forever: after 5 failed
                // syncs in a row a message Gmail can't return is skipped, so newer mail gets in.
                if (msgErr instanceof GmailFetchFailedError && Number(account.sync_failure_count || 0) < 5) throw msgErr;
                console.warn(`Error processing Gmail message ${msgId}:`, msgErr);
              }
            }

            if (typeof newHistoryId === 'string' && newHistoryId.startsWith('backfill:') && oldestFetchedEpochSec !== null) {
              const [, , afterStr, targetHist] = newHistoryId.split(':');
              newHistoryId = `backfill:${oldestFetchedEpochSec}:${afterStr}:${targetHist}`;
            }
          };

          try {
            await syncGmailInbox(false);
          } catch (gmailSyncErr: any) {
            if (classifyTransportError(gmailSyncErr) === 'oauth_unauthorized_401') {
              await syncGmailInbox(true);
            } else {
              throw gmailSyncErr;
            }
          }
        } else if (account.imap_enabled !== false) {
          // IMAP (App Password / Custom IMAP — skipped if configured as SMTP-only)
          const imapHost = internalAccount.imap_host || 'imap.gmail.com';
          const imapPort = internalAccount.imap_port || 993;
          const imapUser = internalAccount.imap_user || account.email;
          // Microsoft inboxes sign in to IMAP with an XOAUTH2 access token, not a password.
          const imapAccessToken =
            internalAccount.auth_type === 'microsoft_oauth'
              ? (await ensureFreshMicrosoftToken(account, 'outlook')).accessToken
              : null;
          const imapPass = imapAccessToken ? null : internalAccount.imap_password || internalAccount.app_password;

          if (imapUser && (imapPass || imapAccessToken)) {
            await assertSafeMailServerHost(imapHost, imapPort);
            const client = createSafeImapClient({
              host: imapHost,
              port: imapPort,
              user: imapUser,
              ...(imapAccessToken ? { accessToken: imapAccessToken } : { pass: imapPass || '' }),
              label: account.email,
            });

            try {
              await client.connect();
              const lock = await client.getMailboxLock('INBOX');

              try {
                const mailbox = client.mailbox;
                if (mailbox && mailbox.exists > 0) {
                  const total = mailbox.exists;
                  const parsedImapCursor = parseBackfillCursor(account.gmail_history_id);
                  const imapBackfill = parsedImapCursor?.kind === 'imap' ? parsedImapCursor : null;
                  const minEpochSec = imapBackfill
                    ? imapBackfill.minEpochSec
                    : Math.floor(lastSyncedTs.getTime() / 1000);
                  const endSeq = imapBackfill ? Math.min(total, imapBackfill.nextEndSeq) : total;
                  const startSeq = Math.max(1, endSeq - limit + 1);
                  let range = `${startSeq}:${endSeq}`;
                  let sawInWindowMessage = false;

                  // UID mode: read every message after the last one synced, oldest first,
                  // a batch at a time. Mail that lands while older mail is still being
                  // caught up on can't be skipped, unlike the newest-N window below.
                  const uidValidity =
                    mailbox.uidValidity !== undefined && mailbox.uidValidity !== null
                      ? String(mailbox.uidValidity)
                      : '';
                  let uidBatch: number[] | null = null;
                  let uidCursorAfter: string | null = null;
                  if (uidValidity) {
                    const uidCursor = parseImapUidCursor(account.gmail_history_id);
                    let lastUid: number;
                    if (uidCursor && uidCursor.uidValidity === uidValidity) {
                      lastUid = uidCursor.lastUid;
                    } else {
                      // First run, an older cursor, or the server renumbered the mailbox:
                      // start from the first message inside the sync window.
                      const inWindow = await client.search(
                        { since: new Date(minEpochSec * 1000) },
                        { uid: true }
                      );
                      const uids = Array.isArray(inWindow) ? inWindow : [];
                      lastUid = uids.length
                        ? Math.min(...uids) - 1
                        : Math.max(0, Number(mailbox.uidNext || 1) - 1);
                    }
                    const pendingRaw = await client.search({ uid: `${lastUid + 1}:*` }, { uid: true });
                    const plan = planImapUidBatch({
                      uidValidity,
                      lastUid,
                      pendingUids: Array.isArray(pendingRaw) ? pendingRaw : [],
                      limit,
                    });
                    uidBatch = plan.batch;
                    uidCursorAfter = plan.nextCursor;
                    range = plan.batch.join(',');
                  }

                  const fetchIterable =
                    uidBatch === null
                      ? client.fetch(range, { envelope: true, flags: true, internalDate: true, source: true })
                      : uidBatch.length > 0
                      ? client.fetch(
                          range,
                          { envelope: true, flags: true, internalDate: true, source: true },
                          { uid: true }
                        )
                      : ([] as any[]);

                  for await (const msg of fetchIterable as AsyncIterable<any>) {
                    const envelope = msg.envelope;
                    if (!envelope) continue;

                    const rawMsgDate =
                      msg.internalDate instanceof Date
                        ? msg.internalDate
                        : typeof msg.internalDate === 'string'
                        ? new Date(msg.internalDate)
                        : envelope.date instanceof Date
                        ? envelope.date
                        : null;
                    if (
                      uidBatch === null &&
                      rawMsgDate &&
                      Number.isFinite(rawMsgDate.getTime()) &&
                      rawMsgDate.getTime() < minEpochSec * 1000
                    ) {
                      continue;
                    }
                    sawInWindowMessage = true;

                    let fromStr = envelope.from?.[0]
                      ? `${envelope.from[0].name || ''} <${envelope.from[0].address || ''}>`.trim()
                      : '';
                    let subject = envelope.subject || '';
                    let messageId = envelope.messageId || `<imap-${msg.uid || msg.seq}@${account.email}>`;
                    let inReplyTo = envelope.inReplyTo || null;
                    let references = inReplyTo;
                    let bodyText = '';
                    let bodyHtml = '';
                    let imapHeaders: Record<string, string | undefined> = {};

                    if (msg.source) {
                      try {
                        const parsed = await simpleParser(msg.source);
                        if (parsed.text) bodyText = parsed.text;
                        if (typeof parsed.html === 'string' && parsed.html) bodyHtml = parsed.html;
                        if (parsed.subject) subject = parsed.subject;
                        if (parsed.messageId) messageId = parsed.messageId;
                        if (parsed.inReplyTo) inReplyTo = parsed.inReplyTo;
                        if (Array.isArray(parsed.references)) {
                          references = parsed.references.join(' ');
                        } else if (parsed.references) {
                          references = parsed.references;
                        }
                        if (parsed.from?.text) fromStr = parsed.from.text;
                        imapHeaders = {
                          ...extractMinimalHeadersSubset(parsed.headers),
                          ...(parsed.headers?.get('x-failed-recipients')
                            ? { 'x-failed-recipients': String(parsed.headers.get('x-failed-recipients')) }
                            : {}),
                        };
                      } catch (parseErr) {
                        console.warn(`Failed to parse MIME for msg #${msg.seq}:`, parseErr);
                      }
                    }

                    let receivedAtStr: string | undefined = undefined;
                    if (msg.internalDate instanceof Date) {
                      receivedAtStr = msg.internalDate.toISOString();
                    } else if (typeof msg.internalDate === 'string') {
                      receivedAtStr = new Date(msg.internalDate).toISOString();
                    }

                    const res = await processIncomingSupabaseMessage({
                      account,
                      from: fromStr,
                      subject,
                      messageId,
                      inReplyTo,
                      references,
                      snippet: bodyText.substring(0, 200) || subject,
                      bodyText: bodyText || subject,
                      bodyHtml: bodyHtml || null,
                      headers: imapHeaders,
                      audienceGateStats,
                      syncStats,
                      receivedAt: receivedAtStr,
                    });

                    if (res.type === 'replied') repliesFound++;
                    if (res.type === 'bounced') bouncesFound++;
                    if (res.type !== 'ignored') {
                      details.push({ accountEmail: account.email, ...res });
                    }
                  }

                  if (uidCursorAfter) {
                    newHistoryId = uidCursorAfter;
                  } else if (startSeq > 1 && sawInWindowMessage) {
                    newHistoryId = `imap_backfill:${startSeq - 1}:${minEpochSec}`;
                  } else if (imapBackfill) {
                    newHistoryId = null;
                  }
                }
              } finally {
                lock.release();
              }

              await client.logout();
            } catch (imapErr: any) {
              if (classifyTransportError(imapErr) === 'auth_permanent') {
                const reason = sanitizeTransportError(imapErr);
                await recordConnectionEvent({
                  workspaceId: account.workspace_id,
                  channel: 'email',
                  provider: account.provider,
                  accountId: account.id,
                  eventType: 'imap_auth_failed',
                  errorCode: String(imapErr?.code || 'IMAP_AUTH_FAILED'),
                  errorMessage: reason,
                });
                await markAccountNeedsReconnect(account.id, reason, account.workspace_id);
                details.push({
                  accountEmail: account.email,
                  type: 'needs_reconnect',
                  error: reason,
                });
              } else {
                await recordConnectionEvent({
                  workspaceId: account.workspace_id,
                  channel: 'email',
                  provider: account.provider,
                  accountId: account.id,
                  eventType: 'imap_connection_failed',
                  errorCode: String(imapErr?.code || 'IMAP_CONN_ERROR'),
                  errorMessage: imapErr?.message || 'IMAP connection failed',
                });
                console.error(`IMAP connection error for ${account.email}:`, imapErr);
              }
            } finally {
              try {
                client.close();
              } catch {
                // Ignore double-close on dropped socket
              }
            }
          }
        }

        // Update last_synced_at, clear sync error/backoff, and persist gmail_history_id cursor
        const updateCursor: any = {
          last_synced_at: new Date().toISOString(),
          last_sync_error: null,
          sync_failure_count: 0,
          sync_backoff_until: null,
        };
        if (newHistoryId !== undefined) {
          updateCursor.gmail_history_id = newHistoryId;
        }
        const { error: curErr } = await admin
          .from('email_accounts')
          .update(updateCursor)
          .eq('id', account.id);
        if (curErr && curErr.code === '42703') {
          const fallbackCursor: any = { last_synced_at: updateCursor.last_synced_at };
          if (newHistoryId) fallbackCursor.gmail_history_id = newHistoryId;
          await admin.from('email_accounts').update(fallbackCursor).eq('id', account.id);
        }
        syncedAccountsCount++;
      } catch (accErr: any) {
        const cleanErr = sanitizeTransportError(accErr);
        const cat = classifyTransportError(accErr);
        const nextFailureCount = Number(account.sync_failure_count || 0) + 1;
        if (
          accErr instanceof GoogleReconnectRequiredError ||
          isInvalidGrantError(accErr) ||
          cat === 'auth_permanent' ||
          cat === 'oauth_unauthorized_401'
        ) {
          await markAccountNeedsReconnect(
            account.id,
            cleanErr || 'Google OAuth authorization expired or revoked (invalid_grant).',
            account.workspace_id
          );
          await admin
            .from('email_accounts')
            .update({ last_sync_error: cleanErr || 'invalid_grant' })
            .eq('id', account.id)
            .then(() => {}, () => {});
          details.push({
            accountEmail: account.email,
            type: 'needs_reconnect',
            error: cleanErr || 'invalid_grant',
          });
        } else {
          const backoffUntil = computeSyncBackoffUntil(nextFailureCount);
          const { error: errUpd } = await admin
            .from('email_accounts')
            .update({
              last_sync_error: cleanErr || accErr?.message || 'Account sync failed',
              sync_failure_count: nextFailureCount,
              sync_backoff_until: backoffUntil,
            })
            .eq('id', account.id);
          if (errUpd && errUpd.code === '42703') {
            await admin
              .from('email_accounts')
              .update({ last_error: cleanErr || accErr?.message || 'Account sync failed' })
              .eq('id', account.id);
          }
          const logPayload = {
            service: 'reply_sync',
            action: isQuietTestAccount(account) ? 'test_account_sync_backoff' : 'account_sync_error',
            workspace_id: account.workspace_id,
            account_id: account.id,
            error: accErr?.message || 'Account sync failed',
            backoff_until: backoffUntil,
          };
          if (isQuietTestAccount(account)) {
            logger.info(logPayload);
          } else {
            logger.error(logPayload);
          }
          details.push({
            accountEmail: account.email,
            type: 'error',
            error: accErr?.message || 'Account sync failed',
          });
        }
      }
    };

    let nextIdx = 0;
    const runAccountWithTimeout = async (account: any) => {
      if (options?.deadlineMs && Date.now() >= options.deadlineMs) {
        timedOutBudget = true;
        return;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          syncOneAccount(account),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`Account sync timed out after ${perAccountTimeoutMs}ms`)),
              perAccountTimeoutMs
            );
          }),
        ]);
      } catch (timeoutErr: any) {
        const nextFailureCount = Number(account.sync_failure_count || 0) + 1;
        const backoffUntil = computeSyncBackoffUntil(nextFailureCount);
        await admin
          .from('email_accounts')
          .update({
            last_sync_error: timeoutErr?.message || 'Account sync timed out',
            sync_failure_count: nextFailureCount,
            sync_backoff_until: backoffUntil,
          })
          .eq('id', account.id)
          .then(() => {}, () => {});
        details.push({
          accountEmail: account.email,
          type: 'timeout',
          error: timeoutErr?.message || 'Account sync timed out',
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (nextIdx < accounts.length) {
          if (options?.deadlineMs && Date.now() >= options.deadlineMs) {
            timedOutBudget = true;
            break;
          }
          const current = accounts[nextIdx++];
          await runAccountWithTimeout(current);
        }
      })
    );

    totalProcessed = repliesFound + bouncesFound;
    syncStats.gate_blocked_by_reason = { ...audienceGateStats.blocked_by_reason };
    await recordJobEvent({
      queue: 'reply_sync',
      state: 'completed',
      workerId: 'reply_sync',
    });
    logger.info({
      service: 'reply_sync',
      action: 'sync_pass_complete',
      synced_accounts: syncedAccountsCount,
      replies_found: repliesFound,
      bounces_found: bouncesFound,
      backlog_skipped: backlogSkipped,
      timed_out_budget: timedOutBudget,
      sync_stats: syncStats,
    });
    return {
      success: true,
      syncedAccounts: syncedAccountsCount,
      repliesFound,
      bouncesFound,
      backlogSkipped,
      timedOutBudget,
      autoPausedCampaigns,
      audienceGateStats,
      syncStats,
      details,
    };
  } catch (err: any) {
    syncError = err?.message || 'Sync cycle error';
    throw err;
  } finally {
    await recordWorkerFinish('reply_sync_worker', totalProcessed, syncError, {
      sync_stats: syncStats,
    });
    delete (globalThis as any)[GLOBAL_SYNC_LOCK_KEY];
  }
}
