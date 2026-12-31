'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Minus, Plus, RefreshCw } from 'lucide-react';
import { InfoDot } from '@/components/whatsapp/hint';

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
  adjustment: 'Plan change',
  'admin.added': 'Added by ScalePods',
  'admin.adjustment': 'Removed by ScalePods',
  topup: 'Top-up',
  refund: 'Refund',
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
    lead_fee_usd: number;
    verification_fee_usd: number;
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
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState<'add' | 'remove' | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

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

  const change = async (direction: 'add' | 'remove') => {
    const n = Math.abs(Number(amount));
    if (!Number.isFinite(n) || n <= 0) {
      setNotice({ ok: false, text: 'Enter how many credits.' });
      return;
    }
    try {
      setSaving(direction);
      setNotice(null);
      const res = await fetch(`/api/email/admin/workspaces/${encodeURIComponent(workspaceId)}/credits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: direction === 'add' ? n : -n,
          note: note.trim() || undefined,
          requestId: crypto.randomUUID(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || `Could not change credits (${res.status})`);
      setNotice({ ok: true, text: json.message || 'Done' });
      setAmount('');
      setNote('');
      await load();
    } catch (e: any) {
      setNotice({ ok: false, text: e?.message || 'Could not change credits' });
    } finally {
      setSaving(null);
    }
  };

  if (loading && !data) return <div className="text-xs text-fg-3 p-4">Loading credits…</div>;
  if (error) return <div className="text-xs text-danger p-4">{error}</div>;
  if (!data) return null;

  const { pool, month } = data;
  const dataFees = month.lead_fee_usd + month.verification_fee_usd;
  const cost = month.platform_cost_usd + dataFees;
  const margin = month.credits_value_usd - cost;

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
          info="What this client can still spend this month. 1 credit is worth $0.01."
          value={pool ? num(pool.available) : '—'}
          sub={pool ? `of ${num(pool.monthly_allowance)} a month` : 'No credit row yet'}
        />
        <Stat info="Credits spent since the 1st of the month. 'Worth' is those credits at $0.01 each." label="Used this month" value={num(month.credits_used)} sub={`worth ${usd(month.credits_value_usd)}`} />
        <Stat info={`What this client's use costs ScalePods this month: AI models ${usd(month.platform_cost_usd)}, lead data ${usd(month.lead_fee_usd)}, e-mail checks ${usd(month.verification_fee_usd)}. Lead and check prices are estimates from the providers' plans. 'Own keys' is spend on the client's own AI keys, which they pay.`} label="Our cost" value={usd(cost)} sub={`data fees ${usd(dataFees)} · own keys ${usd(month.own_key_cost_usd)}`} />
        <Stat
          label="Margin"
          info="Worth of the credits used, minus our cost (AI models, lead data and e-mail checks). Credits come with their plan, so this is not money received. Markup is how many times the provider's price we charge in credits."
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

      <div className="p-3 rounded-xl bg-canvas border border-line space-y-2">
        <div className="text-xs font-medium text-fg-2">
          Add or remove credits
          <InfoDot label="Add or remove credits">Changes their balance at once, without any payment. Use it for goodwill or to correct a mistake.</InfoDot>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="number"
            min="0"
            step="1"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Credits"
            className="w-28 bg-surface border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-fg font-mono tabular-nums outline-none"
          />
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            placeholder="Note (optional), e.g. goodwill for outage"
            className="flex-1 min-w-[180px] bg-surface border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-fg outline-none"
          />
          <button
            type="button"
            disabled={saving !== null}
            onClick={() => change('add')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-success/10 hover:bg-success/20 border border-success/20 text-xs text-success disabled:opacity-50"
          >
            {saving === 'add' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
            Add
          </button>
          <button
            type="button"
            disabled={saving !== null}
            onClick={() => change('remove')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-danger/10 hover:bg-danger/20 border border-danger/20 text-xs text-danger disabled:opacity-50"
          >
            {saving === 'remove' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Minus className="w-3 h-3" />}
            Remove
          </button>
        </div>
        <div className="text-[10px] text-fg-3">
          Shows in the customer&apos;s credit history and is logged under your name. Removing never takes the balance below zero.
        </div>
        {notice && <div className={`text-[11px] ${notice.ok ? 'text-success' : 'text-danger'}`}>{notice.text}</div>}
      </div>

      <Table
        title="Credits by feature"
        info={{
          Credits: 'Credits this feature took from their balance this month.',
          Charges: 'How many separate times credits were taken.',
          'Provider cost': 'What a provider charged ScalePods, where it was recorded. Lead data fees are not recorded yet.',
        }}
        head={['Feature', 'Credits', 'Charges', 'Provider cost']}
        rows={month.by_feature.map((f) => [label(f.feature), num(f.credits), String(f.calls), f.provider_usd ? usd(f.provider_usd) : '—'])}
        empty="No credits used this month."
      />

      <Table
        title="Model calls"
        info={{
          Model: 'The AI model used. "Own key" means the client\'s own key paid.',
          Calls: 'Requests sent to the model.',
          'Tokens in / out': 'Text sent to the model and written back, in tokens (about three quarters of a word each).',
          Cost: 'Worked out from the provider\'s list price.',
        }}
        head={['Model', 'Calls', 'Tokens in / out', 'Cost']}
        rows={month.by_model.map((m) => [m.model, String(m.calls), `${num(m.input)} / ${num(m.output)}`, usd(m.usd)])}
        empty="No model calls this month."
      />

      <Table
        title="Latest credit movements"
        info={{ Credits: 'Minus was spent, plus was added. Shows the newest 25.' }}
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

function Stat({ label, value, sub, tone, info }: { label: string; value: string; sub?: string; tone?: string; info: string }) {
  return (
    <div className="p-2.5 rounded-xl bg-canvas border border-line">
      <span className="text-[10px] text-fg-3 block">
        {label}
        <InfoDot label={label}>{info}</InfoDot>
      </span>
      <span className={`text-sm font-semibold font-mono ${tone || 'text-fg'}`}>{value}</span>
      {sub && <span className="text-[10px] text-fg-3 block">{sub}</span>}
    </div>
  );
}

function Table({ title, head, rows, empty, info }: { title: string; head: string[]; rows: string[][]; empty: string; info?: Record<string, string> }) {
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
                  <th key={h} className="font-medium py-1 pr-3">
                    {h}
                    {info?.[h] && <InfoDot label={h}>{info[h]}</InfoDot>}
                  </th>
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
