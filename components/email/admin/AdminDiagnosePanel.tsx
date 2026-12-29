'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertOctagon, AlertTriangle, Check, CheckCircle2, Copy, Info, Loader2, RefreshCw, Wrench } from 'lucide-react';
import { InfoDot } from '@/components/whatsapp/hint';
import type { DiagnosisFinding, FindingFix, WorkspaceDiagnosis } from '@/lib/email/admin/diagnose';

const SEVERITY_STYLE: Record<DiagnosisFinding['severity'], { label: string; cls: string; Icon: React.ComponentType<any> }> = {
  critical: { label: 'Critical', cls: 'bg-danger/10 text-danger border-danger/20', Icon: AlertOctagon },
  warning: { label: 'Warning', cls: 'bg-warning/10 text-warning border-warning/20', Icon: AlertTriangle },
  info: { label: 'Info', cls: 'bg-surface-2 text-fg-2 border-tint/[0.08]', Icon: Info },
};

/**
 * Support view of one workspace: what is wrong, a message to send the customer, and safe one-click fixes.
 * Fixes go through /fix and are audit logged (ticket and reason optional).
 */
export function AdminDiagnosePanel({
  workspaceId,
  getAuditMeta,
  onRequireStepUp,
  onChanged,
  apiBase,
}: {
  workspaceId: string;
  /** Where the checks and fixes live; the email ones unless the WhatsApp view passes its own. */
  apiBase?: string;
  getAuditMeta: (reason: string) => { ticketId: string; reason: string };
  onRequireStepUp: (retry: () => Promise<void>, label: string) => void;
  onChanged?: () => void;
}) {
  const [diagnosis, setDiagnosis] = useState<WorkspaceDiagnosis | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const base = `${apiBase || '/api/email/admin/workspaces'}/${encodeURIComponent(workspaceId)}`;

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      setNeedsCode(false);
      const res = await fetch(`${base}/diagnose`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      // Shown inside the developer portal too: the email checks need the authenticator at sign-in once.
      if (res.status === 401 || json.code === 'MFA_REQUIRED' || json.code === 'STEP_UP_MFA_REQUIRED') {
        setNeedsCode(true);
        return;
      }
      if (!res.ok || !json.ok) throw new Error(json.error || `Diagnosis failed (${res.status})`);
      setDiagnosis(json.diagnosis as WorkspaceDiagnosis);
    } catch (err: any) {
      setError(err?.message || 'Diagnosis failed');
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    load();
  }, [load]);

  const copyMessage = (f: DiagnosisFinding) => {
    navigator.clipboard?.writeText(f.customerMessage).catch(() => {});
    setCopiedId(f.id);
    setTimeout(() => setCopiedId((cur) => (cur === f.id ? null : cur)), 1500);
  };

  const runFix = (finding: DiagnosisFinding, fix: FindingFix) => {
    const key = `${finding.id}:${fix.action}`;
    const run = async () => {
      try {
        setRunningKey(key);
        setBanner(null);
        const res = await fetch(`${base}/fix`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...getAuditMeta(`${fix.label}: ${finding.title}`),
            action: fix.action,
            targetId: fix.targetId,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (res.status === 403 && json.code === 'STEP_UP_MFA_REQUIRED') {
          onRequireStepUp(run, fix.label);
          return;
        }
        if (!res.ok || !json.ok) throw new Error(json.error || `Fix failed (${res.status})`);
        setBanner({ type: 'ok', text: json.fix?.message || 'Done' });
        await load();
        onChanged?.();
      } catch (err: any) {
        setBanner({ type: 'err', text: err?.message || 'Fix failed' });
      } finally {
        setRunningKey(null);
      }
    };
    void run();
  };

  return (
    <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold text-fg truncate">Diagnose and help this customer<InfoDot label="Diagnose">Critical stops sending or replies. Warning will cause trouble. Note is worth knowing. Copy message gives you words to send the customer.</InfoDot></h2>
          <p className="text-[11px] text-fg-3">
            Plain-language checks, a message you can send the customer, and safe fixes. Fixes never start sending and are audit logged.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-xs text-fg shrink-0 disabled:opacity-60"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Run checks
        </button>
      </div>

      {banner && (
        <div
          className={`text-xs rounded-lg px-3.5 py-2.5 border ${
            banner.type === 'ok' ? 'bg-success/10 border-success/20 text-success' : 'bg-danger/10 border-danger/20 text-danger'
          }`}
        >
          {banner.text}
        </div>
      )}

      {needsCode && (
        <div className="text-xs rounded-lg px-3.5 py-2.5 border bg-warning/10 border-warning/20 text-warning">
          These checks need your authenticator code once per sign-in.{' '}
          <a href={`/admin/email/workspaces/${encodeURIComponent(workspaceId)}`} className="underline font-semibold">
            Enter it in the email tools
          </a>
          , then come back and press Run checks.
        </div>
      )}

      {error && <div className="text-xs rounded-lg px-3.5 py-2.5 border bg-danger/10 border-danger/20 text-danger">{error}</div>}

      {diagnosis && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="px-2 py-0.5 rounded border bg-danger/10 text-danger border-danger/20">{diagnosis.summary.critical} critical</span>
            <span className="px-2 py-0.5 rounded border bg-warning/10 text-warning border-warning/20">{diagnosis.summary.warning} warnings</span>
            <span className="px-2 py-0.5 rounded border bg-surface-2 text-fg-2 border-tint/[0.08]">{diagnosis.summary.info} notes</span>
            <span className="text-fg-3">
              {diagnosis.checksRun.length} checks run{diagnosis.checksFailed.length > 0 ? `, ${diagnosis.checksFailed.length} could not run` : ''}
            </span>
          </div>

          {diagnosis.checksFailed.length > 0 && (
            <div className="text-[11px] rounded-lg px-3 py-2 border bg-warning/10 border-warning/20 text-warning">
              Some checks could not run: {diagnosis.checksFailed.join('; ')}
            </div>
          )}

          {diagnosis.findings.length === 0 ? (
            <div className="py-8 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg flex flex-col items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-success" />
              Nothing looks wrong in this workspace right now.
            </div>
          ) : (
            <ul className="space-y-2">
              {diagnosis.findings.map((f) => {
                const sev = SEVERITY_STYLE[f.severity];
                const SevIcon = sev.Icon;
                return (
                  <li key={f.id} className="border border-tint/[0.08] rounded-lg p-3 space-y-2 min-w-0">
                    <div className="flex items-start gap-2 min-w-0">
                      <span className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${sev.cls}`}>
                        <SevIcon className="w-3 h-3" />
                        {sev.label}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-fg break-words">{f.title}</div>
                        <div className="text-[11px] text-fg-3 break-words">{f.detail}</div>
                      </div>
                    </div>
                    <div className="bg-surface-2 border border-tint/[0.06] rounded-md px-2.5 py-2 text-[11px] text-fg-2 break-words">
                      <span className="text-fg-3">Message for the customer: </span>
                      {f.customerMessage}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyMessage(f)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] text-fg"
                      >
                        {copiedId === f.id ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
                        {copiedId === f.id ? 'Copied' : 'Copy message'}
                      </button>
                      {f.fixes.map((fix) => {
                        const key = `${f.id}:${fix.action}`;
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={runningKey !== null}
                            onClick={() => runFix(f, fix)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-brand/10 hover:bg-brand/20 border border-brand/30 text-[11px] text-brand disabled:opacity-60"
                          >
                            {runningKey === key ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wrench className="w-3 h-3" />}
                            {fix.label}
                          </button>
                        );
                      })}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
