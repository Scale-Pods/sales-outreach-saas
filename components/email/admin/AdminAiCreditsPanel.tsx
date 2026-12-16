'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

const FEATURE_LABELS: Record<string, string> = {
  'email.reply_agent': 'AI reply agent',
  'email.reply_draft': 'AI reply draft',
  'email.reply_classifier': 'Reply sorting',
  'email.decision': 'Reply decision',
  'email.polish': 'Polish reply',
  'email.deliverability': 'Deliverability check',
  'email.transcribe': 'Voice note transcription',
  'email.verification': 'Email verification',
  'leads.search': 'Lead search',
  'leads.enrich': 'Contact reveal',
  copilot: 'AI copilot (sidebar)',
};
const label = (k: string) => FEATURE_LABELS[k] || k;
const usd = (n: number) => `$${n < 1 ? n.toFixed(4) : n.toFixed(2)}`;
const num = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

interface CreditsPayload {
  markup: number;
  pool: {
    balance: number;
    reserved: number;
    available: number;
    monthly_allowance: number;
    plan_tier: string;
    next_reset_at: string | null;
  } | null;
  month: {
    credits_used: number;
    credits_added: number;
    credits_value_usd: number;
    platform_cost_usd: number;
    own_key_cost_usd: number;
    by_feature: Array<{ feature: string; credits: number; calls: number; provider_usd: number }>;
    by_model: Array<{ model: string; calls: number; input: number; output: number; usd: number; platform: boolean }>;
    truncated: boolean;
  };
  recent: Array<{ id: string; at: string; what: string; credits: number; model: string | null }>;
}

/** Admin: a workspace's credit balance and this month's AI, lead and verification spend. */
export function AdminAiCreditsPanel({ workspaceId }: { workspaceId: string }) {
  const [data, setData] = useState<CreditsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/credits`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || `Failed to load credits (${res.status})`);
      setData(json);
    } catch (e: any) {
      setError(e?.message || 'Failed to load credits');
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) return <div className="text-xs text-fg-3 p-4">Loading credits…</div>;
  if (error) return <div className="text-xs text-danger p-4">{error}</div>;
  if (!data) return null;

  const { pool, month } = data;
  const margin = month.credits_value_usd - month.platform_cost_usd;

  return (
    <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-4 min-w-0">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-fg">AI & credits this month</h3>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1 text-xs text-fg-3 hover:text-fg"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 tabular-nums">
        <Stat
          label="Credits left"
          value={pool ? num(pool.available) : '—'}
          sub={pool ? `of ${num(pool.monthly_allowance)} a month` : 'No credit row yet'}
        />
        <Stat label="Used this month" value={num(month.credits_used)} sub={`worth ${usd(month.credits_value_usd)}`} />
        <Stat label="Our model cost" value={usd(month.platform_cost_usd)} sub={`own keys: ${usd(month.own_key_cost_usd)}`} />
        <Stat
          label="Margin"
          value={usd(margin)}
          sub={`markup ${data.markup}x`}
          tone={margin < 0 ? 'text-danger' : 'text-success'}
        />
      </div>

      {pool?.next_reset_at && (
        <div className="text-[11px] text-fg-3">
          Plan: {pool.plan_tier} · credits refill on {new Date(pool.next_reset_at).toLocaleDateString('en-IN')}
          {month.credits_added > 0 && ` · ${num(month.credits_added)} credits added this month`}
        </div>
      )}

      <Table
        title="Credits by feature"
        head={['Feature', 'Credits', 'Charges', 'Provider cost']}
        rows={month.by_feature.map((f) => [label(f.feature), num(f.credits), String(f.calls), f.provider_usd ? usd(f.provider_usd) : '—'])}
        empty="No credits used this month."
      />

      <Table
        title="Model calls"
        head={['Model', 'Calls', 'Tokens in / out', 'Cost']}
        rows={month.by_model.map((m) => [m.model, String(m.calls), `${num(m.input)} / ${num(m.output)}`, usd(m.usd)])}
        empty="No model calls this month."
      />

      <Table
        title="Latest credit movements"
        head={['When', 'What', 'Credits']}
        rows={data.recent.map((r) => [
          new Date(r.at).toLocaleString('en-IN', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
          label(r.what),
          `${r.credits > 0 ? '+' : ''}${num(r.credits)}`,
        ])}
        empty="No credit movements yet."
      />

      {month.truncated && <div className="text-[11px] text-warning">Very busy month: totals cover the first rows only.</div>}
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="p-2.5 rounded-xl bg-canvas border border-line">
      <span className="text-[10px] text-fg-3 block">{label}</span>
      <span className={`text-sm font-semibold font-mono ${tone || 'text-fg'}`}>{value}</span>
      {sub && <span className="text-[10px] text-fg-3 block">{sub}</span>}
    </div>
  );
}

function Table({ title, head, rows, empty }: { title: string; head: string[]; rows: string[][]; empty: string }) {
  return (
    <div className="space-y-1.5 min-w-0">
      <div className="text-xs font-medium text-fg-2">{title}</div>
      {rows.length === 0 ? (
        <div className="text-[11px] text-fg-3">{empty}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] tabular-nums">
            <thead>
              <tr className="text-fg-3 text-left">
                {head.map((h) => (
                  <th key={h} className="font-medium py-1 pr-3">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-tint/[0.06] text-fg-2">
                  {r.map((c, j) => (
                    <td key={j} className="py-1 pr-3 whitespace-nowrap">{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
