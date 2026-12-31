'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertOctagon, ArrowUpRight, CheckCircle2, Loader2, Mail, RefreshCw, Stethoscope } from 'lucide-react';
import { InfoDot } from '@/components/whatsapp/hint';
import type { PlatformAttention } from '@/lib/email/admin/attention';

const TONE = {
  critical: 'bg-danger/10 text-danger border-danger/20',
  warning: 'bg-warning/10 text-warning border-warning/20',
  info: 'bg-surface-2 text-fg-2 border-tint/[0.08]',
} as const;

function ago(iso: string | null) {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

/** Overview card: every customer workspace with something wrong right now, worst first. */
export function AdminAttentionPanel({ channel = 'email' }: { channel?: 'email' | 'whatsapp' }) {
  const wa = channel === 'whatsapp';
  const endpoint = wa ? '/api/email/admin/whatsapp/attention' : '/api/email/admin/attention';
  const [data, setData] = useState<PlatformAttention | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(endpoint, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || `Could not load (${res.status})`);
      setData(json.attention as PlatformAttention);
    } catch (err: any) {
      setError(err?.message || 'Could not load');
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    load();
  }, [load]);

  const [digestState, setDigestState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [digestNote, setDigestNote] = useState<string | null>(null);
  const sendDigest = async () => {
    try {
      setDigestState('sending');
      setDigestNote(null);
      const res = await fetch('/api/email/admin/attention/digest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || `Could not send (${res.status})`);
      if (!json.sent) throw new Error('The mailer did not accept it. Check the system mail settings.');
      setDigestState('sent');
      setDigestNote(`Sent to ${(json.recipients || []).join(', ')}`);
    } catch (err: any) {
      setDigestState('error');
      setDigestNote(err?.message || 'Could not send');
    }
  };

  return (
    <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <Stethoscope className="w-4 h-4 text-fg-3 shrink-0" />
          <h2 className="text-xs font-semibold text-fg truncate">
            Customers needing attention{data ? ` (${data.workspaces.length})` : ''}
            <InfoDot label="Customers needing attention">Accounts with something broken or waiting, worst first. The labels say what it is. Diagnose opens the checks for that account.</InfoDot>
          </h2>
        </div>
        <div className="flex items-center gap-2 shrink-0">
        {!wa && (
          <button
            type="button"
            onClick={sendDigest}
            disabled={digestState === 'sending'}
            title="Send today's digest to the ScalePods team now"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-xs text-fg disabled:opacity-60"
          >
            {digestState === 'sending' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
            Email it now
          </button>
        )}
        <button
          type="button"
          onClick={load}
          disabled={loading}
          title="Run the checks again now"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-xs text-fg disabled:opacity-60"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Check again
        </button>
        </div>
      </div>
      {!wa && <p className="text-[11px] text-fg-3">
        This list is also e-mailed to the team each morning after 9:00 India time, on days when something needs someone.
        {digestNote && (
          <span className={digestState === 'error' ? ' text-danger' : ' text-success'}> {digestNote}</span>
        )}
      </p>}

      {error && <div className="text-xs rounded-lg px-3.5 py-2.5 border bg-danger/10 border-danger/20 text-danger">{error}</div>}

      {data && data.engine.stale && (
        <div className="flex items-start gap-2 text-xs rounded-lg px-3.5 py-2.5 border bg-danger/10 border-danger/20 text-danger">
          <AlertOctagon className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {wa
              ? `The sending engine last ran ${ago(data.engine.lastTickAt)}. WhatsApp campaigns wait for it, for every customer.`
              : `The email engine last ran ${ago(data.engine.lastTickAt)}. Scheduled sends, reply sync and verification wait for it, for every customer.`}
          </span>
        </div>
      )}

      {data && (data.truncated.length > 0 || data.checksFailed.length > 0) && (
        <div className="text-[11px] rounded-lg px-3 py-2 border bg-warning/10 border-warning/20 text-warning">
          {data.checksFailed.length > 0 ? `Some checks could not run: ${data.checksFailed.join('; ')}. ` : ''}
          {data.truncated.length > 0 ? `Partial results (row cap reached) for: ${data.truncated.join(', ')}.` : ''}
        </div>
      )}

      {data && data.workspaces.length === 0 ? (
        <div className="py-6 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg flex flex-col items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-success" />
          No customer workspace needs attention right now.
        </div>
      ) : (
        data && (
          <ul className="divide-y divide-tint/[0.06] border border-tint/[0.08] rounded-lg">
            {data.workspaces.map((w) => (
              <li key={w.workspaceId} className="flex flex-col md:flex-row md:items-center gap-2 px-3 py-2.5 min-w-0">
                <div className="min-w-0 md:w-56 shrink-0">
                  <div className="text-xs font-medium text-fg truncate">{w.name}</div>
                  <div className="text-[10px] font-mono text-fg-3 truncate">{w.workspaceId}</div>
                </div>
                <div className="flex flex-wrap gap-1.5 flex-1 min-w-0">
                  {w.issues.map((i) => (
                    <span key={`${i.channel || ''}${i.kind}`} className={`text-[10.5px] px-1.5 py-0.5 rounded border ${TONE[i.severity]}`}>
                      {i.label}
                    </span>
                  ))}
                </div>
                <Link
                  href={`/admin/${wa || w.issues.every((i) => i.channel === 'whatsapp') ? 'whatsapp' : 'email'}/workspaces/${w.workspaceId}?tab=diagnose`}
                  className="inline-flex items-center gap-1 text-[11px] text-brand hover:underline shrink-0"
                >
                  Diagnose
                  <ArrowUpRight className="w-3 h-3" />
                </Link>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
