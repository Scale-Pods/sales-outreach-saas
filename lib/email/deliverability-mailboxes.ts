import { bounceSeverity, MIN_SENDS_FOR_WARNING } from './deliverability-agent';

export interface MailboxDeliverabilityRow {
  account_id: string;
  email: string;
  is_active: boolean;
  sent: number;
  bounced: number;
  bounce_rate: number | null;
  status: 'healthy' | 'warning' | 'critical' | 'paused' | 'not_enough_data' | 'idle';
  note: string;
}

const pct = (r: number) => `${(r * 100).toFixed(1)}%`;

/** Bounces per mailbox over the agent's 30-day window, worst first, each with a plain-language note. */
export function mailboxDeliverabilityRows(
  contacted: Array<{ assigned_account_id?: string | null; status?: string | null; bounced_at?: string | null }>,
  accounts: Array<{ id: string; email: string; is_active?: boolean | null }>
): MailboxDeliverabilityRow[] {
  const tally = new Map<string, { sent: number; bounced: number }>();
  for (const l of contacted) {
    if (!l.assigned_account_id) continue;
    const t = tally.get(l.assigned_account_id) || { sent: 0, bounced: 0 };
    t.sent++;
    if (l.status === 'bounced' || l.bounced_at) t.bounced++;
    tally.set(l.assigned_account_id, t);
  }
  const rank: Record<MailboxDeliverabilityRow['status'], number> = {
    critical: 0, warning: 1, paused: 2, healthy: 3, not_enough_data: 4, idle: 5,
  };
  return accounts
    .map((a): MailboxDeliverabilityRow => {
      const { sent, bounced } = tally.get(a.id) || { sent: 0, bounced: 0 };
      const rate = sent > 0 ? bounced / sent : null;
      const isActive = a.is_active !== false;
      let status: MailboxDeliverabilityRow['status'];
      let note: string;
      if (sent === 0) {
        status = isActive ? 'idle' : 'paused';
        note = isActive ? 'No emails sent from this inbox in the last 30 days.' : 'Paused, and nothing sent in the last 30 days.';
      } else if (bounceSeverity(sent, bounced) === 'critical') {
        status = 'critical';
        note = `${pct(rate!)} of emails bounced. Over 5% can hurt your domain, so pause this inbox and clean the list it sends to.`;
      } else if (bounceSeverity(sent, bounced) === 'warning') {
        status = 'warning';
        note = `${pct(rate!)} of emails bounced. Under 3% is healthy, so check the list before sending more.`;
      } else if (sent < MIN_SENDS_FOR_WARNING) {
        status = 'not_enough_data';
        note = `Only ${sent} sent so far, too few to judge. Bounce rates count from ${MIN_SENDS_FOR_WARNING} emails.`;
      } else {
        status = isActive ? 'healthy' : 'paused';
        note = isActive ? `${pct(rate!)} bounced, within the healthy range.` : `Paused. ${pct(rate!)} bounced before it stopped.`;
      }
      return { account_id: a.id, email: a.email, is_active: isActive, sent, bounced, bounce_rate: rate, status, note };
    })
    .sort((x, y) => rank[x.status] - rank[y.status] || (y.bounce_rate ?? -1) - (x.bounce_rate ?? -1) || y.sent - x.sent);
}

/** Direction of the health score across recent checks (cycles newest first). */
export function healthScoreTrend(cycles: Array<{ health_score: number; created_at: string }>): {
  direction: 'up' | 'down' | 'flat';
  from: number;
  to: number;
  checks: number;
  text: string;
} | null {
  const list = (cycles || []).filter((c) => Number.isFinite(c?.health_score));
  if (list.length < 2) return null;
  const to = list[0].health_score;
  const from = list[list.length - 1].health_score;
  const diff = to - from;
  const direction = Math.abs(diff) < 3 ? 'flat' : diff > 0 ? 'up' : 'down';
  const text =
    direction === 'flat'
      ? `Steady at about ${to} over the last ${list.length} checks.`
      : `${direction === 'up' ? 'Up' : 'Down'} from ${from} to ${to} over the last ${list.length} checks.`;
  return { direction, from, to, checks: list.length, text };
}
