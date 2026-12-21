/**
 * A health check of the customer's workspace, taken the moment they open a support ticket.
 *
 * The live Diagnose tab shows how the workspace looks now; this snapshot shows how it looked when the
 * customer wrote in, which matters once something has recovered on its own. It is stored in
 * support_tickets.context.diagnosis (context is never returned to the customer, unlike auto_context),
 * shown on the ticket workbench and summed up in the team's ticket e-mail.
 *
 * Reads only, never throws, and gives up after a few seconds so a slow check never holds a ticket back.
 */
import { diagnoseWorkspace, type FindingSeverity, type WorkspaceDiagnosis } from './diagnose';

type Db = { from: (table: string) => any };

export const TICKET_DIAGNOSIS_TIMEOUT_MS = 6_000;
export const TICKET_DIAGNOSIS_MAX_FINDINGS = 15;
const SEVERITIES: FindingSeverity[] = ['critical', 'warning', 'info'];

export interface TicketDiagnosisFinding {
  id: string;
  area: string;
  severity: FindingSeverity;
  title: string;
  detail: string;
  customerMessage: string;
}

export interface TicketDiagnosis {
  checkedAt: string;
  summary: { critical: number; warning: number; info: number };
  findings: TicketDiagnosisFinding[];
  /** Findings left out to keep the ticket small. */
  moreFindings: number;
  /** Checks whose query failed, so "nothing found" is not read as "all clear". */
  checksFailed: number;
}

const clip = (v: unknown, n: number) => String(v ?? '').slice(0, n);

/** The part of a full diagnosis worth keeping on a ticket (no fix buttons, capped lengths). */
export function compactDiagnosis(d: WorkspaceDiagnosis): TicketDiagnosis {
  const kept = d.findings.slice(0, TICKET_DIAGNOSIS_MAX_FINDINGS);
  return {
    checkedAt: d.checkedAt,
    summary: { critical: d.summary.critical, warning: d.summary.warning, info: d.summary.info },
    findings: kept.map((f) => ({
      id: clip(f.id, 120),
      area: clip(f.area, 40),
      severity: f.severity,
      title: clip(f.title, 200),
      detail: clip(f.detail, 600),
      customerMessage: clip(f.customerMessage, 800),
    })),
    moreFindings: Math.max(0, d.findings.length - kept.length),
    checksFailed: d.checksFailed.length,
  };
}

/** Reads a stored snapshot back from a ticket row, or null when there is none or it looks wrong. */
export function readTicketDiagnosis(ticket: { context?: unknown } | null | undefined): TicketDiagnosis | null {
  const ctx = ticket?.context;
  if (!ctx || typeof ctx !== 'object') return null;
  const d = (ctx as Record<string, unknown>).diagnosis as Record<string, any> | undefined;
  if (!d || typeof d !== 'object' || typeof d.checkedAt !== 'string' || !Array.isArray(d.findings)) return null;
  const s = d.summary || {};
  return {
    checkedAt: d.checkedAt,
    summary: { critical: Number(s.critical) || 0, warning: Number(s.warning) || 0, info: Number(s.info) || 0 },
    findings: d.findings
      .filter((f: any) => f && typeof f.title === 'string' && SEVERITIES.includes(f.severity))
      .slice(0, TICKET_DIAGNOSIS_MAX_FINDINGS)
      .map((f: any) => ({
        id: clip(f.id, 120),
        area: clip(f.area, 40),
        severity: f.severity as FindingSeverity,
        title: clip(f.title, 200),
        detail: clip(f.detail, 600),
        customerMessage: clip(f.customerMessage, 800),
      })),
    moreFindings: Number(d.moreFindings) || 0,
    checksFailed: Number(d.checksFailed) || 0,
  };
}

/** Context with the snapshot taken out, for places that print the rest of it as JSON. */
export function contextWithoutDiagnosis(ctx: unknown): Record<string, unknown> {
  if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) return {};
  const { diagnosis: _drop, ...rest } = ctx as Record<string, unknown>;
  return rest;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

export interface AttachDiagnosisDeps {
  db: Db;
  opsDb: Db | null;
  ticketId: string;
  workspaceId: string | null | undefined;
  now?: Date;
  timeoutMs?: number;
  diagnose?: typeof diagnoseWorkspace;
}

/**
 * Runs the workspace health check and saves the snapshot on the ticket. Returns it, or null when the
 * ticket has no workspace, the check was too slow or anything failed. Keeps whatever else is in context.
 */
export async function attachTicketDiagnosis(deps: AttachDiagnosisDeps): Promise<TicketDiagnosis | null> {
  const { db, opsDb, ticketId, workspaceId } = deps;
  if (!ticketId || !workspaceId) return null;
  try {
    const diagnose = deps.diagnose ?? diagnoseWorkspace;
    const full = await withTimeout(
      diagnose(db, opsDb, workspaceId, deps.now ?? new Date()),
      deps.timeoutMs ?? TICKET_DIAGNOSIS_TIMEOUT_MS
    );
    const snapshot = compactDiagnosis(full);

    // re-read context right before writing so nothing saved since the insert is lost
    const { data: row, error: readErr } = await db
      .from('support_tickets')
      .select('id, workspace_id, context')
      .eq('id', ticketId)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    if (readErr || !row) return null;
    const base = row.context && typeof row.context === 'object' && !Array.isArray(row.context) ? row.context : {};
    const { error: writeErr } = await db
      .from('support_tickets')
      .update({ context: { ...base, diagnosis: snapshot } })
      .eq('id', ticketId)
      .eq('workspace_id', workspaceId);
    if (writeErr) return null;
    return snapshot;
  } catch (err) {
    console.warn('[support] ticket diagnosis skipped', err instanceof Error ? err.message : String(err));
    return null;
  }
}

/** One line for the e-mail subject area and lists, like "1 urgent problem, 2 to look at". */
export function diagnosisHeadline(d: TicketDiagnosis): string {
  const parts: string[] = [];
  if (d.summary.critical) parts.push(`${d.summary.critical} urgent ${d.summary.critical === 1 ? 'problem' : 'problems'}`);
  if (d.summary.warning) parts.push(`${d.summary.warning} to look at`);
  if (d.summary.info) parts.push(`${d.summary.info} ${d.summary.info === 1 ? 'note' : 'notes'}`);
  if (!parts.length) return d.checksFailed ? 'No problems found, but some checks could not run' : 'No problems found';
  return parts.join(', ');
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const DOT: Record<FindingSeverity, string> = { critical: '#DC2626', warning: '#D97706', info: '#6B7280' };

/** "What we found" block for the team's ticket e-mail. */
export function diagnosisEmailHtml(d: TicketDiagnosis): string {
  const items = d.findings
    .map(
      (f) =>
        `<li style="margin:0 0 8px"><span style="color:${DOT[f.severity]};font-weight:bold">${esc(f.severity)}</span> · <b>${esc(f.title)}</b><br><span style="color:#6B7280">${esc(f.detail)}</span></li>`
    )
    .join('');
  const more = d.moreFindings ? `<p style="margin:6px 0 0;color:#6B7280">and ${d.moreFindings} more on the ticket page.</p>` : '';
  const failed = d.checksFailed
    ? `<p style="margin:6px 0 0;color:#6B7280">${d.checksFailed} ${d.checksFailed === 1 ? 'check' : 'checks'} could not run.</p>`
    : '';
  return `<p style="margin:18px 0 6px;font-size:13px;font-weight:bold;color:#111827">What we found when the ticket came in: ${esc(diagnosisHeadline(d))}</p>${
    items ? `<ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.5;color:#374151">${items}</ul>` : ''
  }${more}${failed}`;
}
