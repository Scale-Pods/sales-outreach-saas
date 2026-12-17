/**
 * One search box for the developer portal: type anything a customer might quote
 * (a workspace name or id, an account email, a mailbox, a lead, a campaign name,
 * a ticket number like SP-12 or #3) and get every match, grouped, with a link.
 *
 * Reads only. Lead emails and names are masked like every other admin view; the
 * admin opens Trace a lead to see more. No secret column is ever selected.
 */

import { isValidUuid, maskEmail, maskName } from './mask';

type Db = { from: (table: string) => any };

export type SearchKind = 'workspace' | 'user' | 'inbox' | 'campaign' | 'lead' | 'ticket';

export const SEARCH_KINDS: readonly SearchKind[] = ['workspace', 'user', 'inbox', 'campaign', 'lead', 'ticket'];

export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle: string;
  workspaceId: string | null;
  workspaceName: string | null;
  href: string;
}

export interface SearchUser {
  id: string;
  email?: string | null;
  created_at?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

export interface AdminSearchDeps {
  db: Db;
  /** Every sign-in account. Only called when the query could match a person. */
  listUsers?: () => Promise<SearchUser[]>;
}

export interface AdminSearchResult {
  query: string;
  kind: ParsedQuery['kind'];
  total: number;
  groups: Record<SearchKind, SearchHit[]>;
}

export interface ParsedQuery {
  text: string;
  kind: 'empty' | 'uuid' | 'email' | 'ticket' | 'subscription' | 'text';
  uuid?: string;
  ticketNumber?: number;
  /** true for SP-12, false for #12 or a bare number (could be either kind of number) */
  ticketIsGlobal?: boolean;
}

export const PER_KIND_LIMIT = 8;
const MIN_TEXT_LENGTH = 2;

export function parseAdminSearch(input: unknown): ParsedQuery {
  const text = String(input ?? '').trim().slice(0, 120);
  if (!text) return { text, kind: 'empty' };
  if (isValidUuid(text)) return { text, kind: 'uuid', uuid: text.toLowerCase() };
  const sp = text.match(/^sp[-\s]?(\d{1,9})$/i);
  if (sp) return { text, kind: 'ticket', ticketNumber: Number(sp[1]), ticketIsGlobal: true };
  const hash = text.match(/^#?(\d{1,9})$/);
  if (hash) return { text, kind: 'ticket', ticketNumber: Number(hash[1]), ticketIsGlobal: false };
  if (/^sub_[A-Za-z0-9]+$/.test(text)) return { text, kind: 'subscription' };
  if (text.includes('@') && !/\s/.test(text)) return { text: text.toLowerCase(), kind: 'email' };
  return { text, kind: 'text' };
}

/** Safe inside an ilike pattern: escapes % _ \ and drops characters PostgREST treats as syntax. */
export function likePattern(value: string): string {
  const clean = value
    .slice(0, 80)
    .replace(/[\\%_]/g, (c) => `\\${c}`)
    .replace(/[,()"*]/g, ' ')
    .trim();
  return `%${clean}%`;
}

/** What goes in the audit log: the query, with any email in it masked. */
export function auditableQuery(parsed: ParsedQuery): string {
  if (parsed.kind === 'email') return maskEmail(parsed.text);
  return parsed.text.replace(/[^\s@]+@[^\s@]+/g, (m) => maskEmail(m)).slice(0, 80);
}

function emptyGroups(): Record<SearchKind, SearchHit[]> {
  return { workspace: [], user: [], inbox: [], campaign: [], lead: [], ticket: [] };
}

async function rows(build: () => any): Promise<any[]> {
  try {
    const { data, error } = await build();
    if (error) return [];
    return Array.isArray(data) ? data : data ? [data] : [];
  } catch {
    return [];
  }
}

function uniqueBy<T>(list: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of list) {
    const k = key(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

const wsHref = (id: string, tab?: string) =>
  `/admin/email/workspaces/${encodeURIComponent(id)}${tab ? `?tab=${tab}` : ''}`;

function userName(u: SearchUser): string {
  const m = (u.user_metadata || {}) as Record<string, unknown>;
  return String(m.full_name || m.name || '').trim();
}

export async function runAdminSearch(input: unknown, deps: AdminSearchDeps): Promise<AdminSearchResult> {
  const parsed = parseAdminSearch(input);
  const groups = emptyGroups();
  const result = (): AdminSearchResult => ({
    query: parsed.text,
    kind: parsed.kind,
    total: SEARCH_KINDS.reduce((n, k) => n + groups[k].length, 0),
    groups,
  });
  if (parsed.kind === 'empty') return result();
  if (parsed.kind === 'text' && parsed.text.length < MIN_TEXT_LENGTH) return result();

  const { db } = deps;
  const q = parsed.text;
  const pattern = likePattern(q);
  const L = PER_KIND_LIMIT;

  // ---- Workspaces --------------------------------------------------------
  let workspaceRows: any[] = [];
  if (parsed.kind === 'uuid') {
    workspaceRows = await rows(() => db.from('workspaces').select('id, name, owner_id, created_at').eq('id', parsed.uuid).limit(1));
  } else if (parsed.kind === 'subscription') {
    const subs = await rows(
      () => db.from('workspace_subscriptions').select('workspace_id').eq('razorpay_subscription_id', q).limit(L)
    );
    const ids = subs.map((s) => s.workspace_id).filter(Boolean);
    if (ids.length) {
      workspaceRows = await rows(() => db.from('workspaces').select('id, name, owner_id, created_at').in('id', ids).limit(L));
    }
  } else if (parsed.kind === 'text') {
    workspaceRows = await rows(
      () => db.from('workspaces').select('id, name, owner_id, created_at').ilike('name', pattern).order('created_at', { ascending: false }).limit(L)
    );
  }

  // ---- People (sign-in accounts) ----------------------------------------
  let userHits: Array<{ user: SearchUser; workspaceIds: string[] }> = [];
  if (deps.listUsers && (parsed.kind === 'uuid' || parsed.kind === 'email' || parsed.kind === 'text')) {
    let users: SearchUser[] = [];
    try {
      users = await deps.listUsers();
    } catch {
      users = [];
    }
    const needle = q.toLowerCase();
    const matched = users
      .filter((u) => {
        if (parsed.kind === 'uuid') return String(u.id).toLowerCase() === parsed.uuid;
        const email = String(u.email || '').toLowerCase();
        if (email.includes(needle)) return true;
        return parsed.kind === 'text' && userName(u).toLowerCase().includes(needle);
      })
      .slice(0, L);
    if (matched.length) {
      const ids = matched.map((u) => u.id);
      const [owned, member] = await Promise.all([
        rows(() => db.from('workspaces').select('id, owner_id').in('owner_id', ids).limit(200)),
        rows(() => db.from('workspace_members').select('workspace_id, user_id').in('user_id', ids).limit(200)),
      ]);
      userHits = matched.map((user) => ({
        user,
        workspaceIds: Array.from(
          new Set([
            ...owned.filter((w) => w.owner_id === user.id).map((w) => w.id),
            ...member.filter((m) => m.user_id === user.id).map((m) => m.workspace_id),
          ].filter(Boolean))
        ),
      }));
    }
  }

  // ---- Sending mailboxes -------------------------------------------------
  let inboxRows: any[] = [];
  const inboxCols = 'id, workspace_id, email, display_name, provider, status, is_active';
  if (parsed.kind === 'uuid') {
    inboxRows = await rows(() => db.from('email_accounts').select(inboxCols).eq('id', parsed.uuid).limit(1));
  } else if (parsed.kind === 'email' || parsed.kind === 'text') {
    inboxRows = await rows(() => db.from('email_accounts').select(inboxCols).ilike('email', pattern).limit(L));
  }

  // ---- Campaigns ---------------------------------------------------------
  let campaignRows: any[] = [];
  const campaignCols = 'id, workspace_id, name, status, created_at';
  if (parsed.kind === 'uuid') {
    campaignRows = await rows(() => db.from('campaigns').select(campaignCols).eq('id', parsed.uuid).limit(1));
  } else if (parsed.kind === 'text') {
    campaignRows = await rows(
      () => db.from('campaigns').select(campaignCols).ilike('name', pattern).order('created_at', { ascending: false }).limit(L)
    );
  }

  // ---- Leads (masked) ----------------------------------------------------
  let leadRows: any[] = [];
  const leadCols = 'id, workspace_id, email, first_name, last_name, company, verification_status';
  if (parsed.kind === 'uuid') {
    leadRows = await rows(() => db.from('leads').select(leadCols).eq('id', parsed.uuid).limit(1));
  } else if (parsed.kind === 'email') {
    leadRows = await rows(() => db.from('leads').select(leadCols).ilike('email', pattern).limit(L));
  } else if (parsed.kind === 'text' && q.length >= 3) {
    const [byEmail, byCompany] = await Promise.all([
      rows(() => db.from('leads').select(leadCols).ilike('email', pattern).limit(L)),
      rows(() => db.from('leads').select(leadCols).ilike('company', pattern).limit(L)),
    ]);
    leadRows = uniqueBy([...byEmail, ...byCompany], (r) => r.id).slice(0, L);
  }

  // ---- Tickets -----------------------------------------------------------
  let ticketRows: any[] = [];
  const ticketCols = 'id, workspace_id, ticket_number, global_number, subject, status, user_email, created_at';
  if (parsed.kind === 'uuid') {
    ticketRows = await rows(() => db.from('support_tickets').select(ticketCols).eq('id', parsed.uuid).limit(1));
  } else if (parsed.kind === 'ticket' && parsed.ticketNumber) {
    const byGlobal = await rows(
      () => db.from('support_tickets').select(ticketCols).eq('global_number', parsed.ticketNumber).limit(1)
    );
    const byLocal = parsed.ticketIsGlobal
      ? []
      : await rows(
          () => db.from('support_tickets').select(ticketCols).eq('ticket_number', parsed.ticketNumber)
            .order('created_at', { ascending: false }).limit(L)
        );
    ticketRows = uniqueBy([...byGlobal, ...byLocal], (r) => r.id).slice(0, L);
  } else if (parsed.kind === 'email') {
    ticketRows = await rows(
      () => db.from('support_tickets').select(ticketCols).ilike('user_email', pattern).order('created_at', { ascending: false }).limit(L)
    );
  } else if (parsed.kind === 'text') {
    ticketRows = await rows(
      () => db.from('support_tickets').select(ticketCols).ilike('subject', pattern).order('created_at', { ascending: false }).limit(L)
    );
  }

  // ---- Workspace names for everything above ------------------------------
  const wsNames = new Map<string, string>(workspaceRows.map((w) => [w.id, w.name || 'Untitled workspace']));
  const wantedWs = new Set<string>();
  for (const r of [...inboxRows, ...campaignRows, ...leadRows, ...ticketRows]) if (r.workspace_id) wantedWs.add(r.workspace_id);
  for (const u of userHits) for (const id of u.workspaceIds) wantedWs.add(id);
  const missing = Array.from(wantedWs).filter((id) => !wsNames.has(id));
  if (missing.length) {
    const extra = await rows(() => db.from('workspaces').select('id, name').in('id', missing.slice(0, 200)));
    for (const w of extra) wsNames.set(w.id, w.name || 'Untitled workspace');
  }
  const wsName = (id: string | null | undefined) => (id ? wsNames.get(id) || null : null);

  groups.workspace = workspaceRows.slice(0, L).map((w) => ({
    kind: 'workspace',
    id: w.id,
    title: w.name || 'Untitled workspace',
    subtitle: `Workspace · ${w.id}`,
    workspaceId: w.id,
    workspaceName: w.name || null,
    href: wsHref(w.id),
  }));

  groups.user = userHits.map(({ user, workspaceIds }) => {
    const first = workspaceIds[0] || null;
    const name = userName(user);
    const wsCount = workspaceIds.length;
    return {
      kind: 'user',
      id: user.id,
      title: user.email || name || user.id,
      subtitle: [
        name && user.email ? name : null,
        wsCount === 0 ? 'No workspace' : wsCount === 1 ? `In ${wsName(first) || 'one workspace'}` : `In ${wsCount} workspaces`,
      ]
        .filter(Boolean)
        .join(' · '),
      workspaceId: first,
      workspaceName: wsName(first),
      href: first ? wsHref(first) : `/admin/email/workspaces`,
    };
  });

  groups.inbox = inboxRows.map((a) => ({
    kind: 'inbox',
    id: a.id,
    title: a.email || 'Mailbox',
    subtitle: [
      'Sending mailbox',
      a.provider || null,
      a.is_active === false ? 'turned off' : a.status || null,
      wsName(a.workspace_id),
    ]
      .filter(Boolean)
      .join(' · '),
    workspaceId: a.workspace_id || null,
    workspaceName: wsName(a.workspace_id),
    href: a.workspace_id ? wsHref(a.workspace_id, 'inboxes') : '/admin/email/workspaces',
  }));

  groups.campaign = campaignRows.map((c) => ({
    kind: 'campaign',
    id: c.id,
    title: c.name || 'Untitled campaign',
    subtitle: ['Campaign', c.status || null, wsName(c.workspace_id)].filter(Boolean).join(' · '),
    workspaceId: c.workspace_id || null,
    workspaceName: wsName(c.workspace_id),
    href: c.workspace_id ? wsHref(c.workspace_id, 'dispatch') : '/admin/email/workspaces',
  }));

  groups.lead = leadRows.map((l) => {
    const name = [maskName(l.first_name), maskName(l.last_name)].filter(Boolean).join(' ');
    return {
      kind: 'lead',
      id: l.id,
      title: maskEmail(l.email),
      subtitle: ['Lead', name || null, l.company || null, wsName(l.workspace_id)].filter(Boolean).join(' · '),
      workspaceId: l.workspace_id || null,
      workspaceName: wsName(l.workspace_id),
      href: l.workspace_id ? wsHref(l.workspace_id, 'trace') : '/admin/email/workspaces',
    };
  });

  groups.ticket = ticketRows.map((t) => {
    const ref = t.global_number ? `SP-${t.global_number}` : `#${t.ticket_number ?? ''}`;
    return {
      kind: 'ticket',
      id: t.id,
      title: `${ref} ${t.subject || 'Support ticket'}`.trim(),
      subtitle: ['Ticket', t.status || null, t.user_email || null, wsName(t.workspace_id)].filter(Boolean).join(' · '),
      workspaceId: t.workspace_id || null,
      workspaceName: wsName(t.workspace_id),
      href: `/admin/email/tickets/${encodeURIComponent(t.id)}`,
    };
  });

  return result();
}
