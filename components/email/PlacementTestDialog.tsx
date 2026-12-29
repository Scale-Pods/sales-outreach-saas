'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { MailSearch, RefreshCw } from 'lucide-react';
import { Checkbox, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Select } from '@/components/email/ui';
import { MAX } from '@/lib/validation/limits';

type Account = {
  id: string;
  email: string;
  provider: string;
  is_active?: boolean;
  imap_enabled?: boolean;
  connection_status?: string | null;
};
type Result = {
  account_id: string;
  email: string;
  folder: string;
  sees_tabs: boolean;
  same_domain: boolean;
  error?: string;
};
type Test = { id: string; sender_email: string; subject: string; results: Result[]; created_at: string };

const FOLDER: Record<string, { label: string; tone: string }> = {
  inbox: { label: 'Inbox', tone: 'text-success' },
  promotions: { label: 'Promotions tab', tone: 'text-warning' },
  spam: { label: 'Spam', tone: 'text-danger' },
  other: { label: 'Another folder', tone: 'text-warning' },
  waiting: { label: 'Not arrived yet', tone: 'text-fg-3' },
  send_failed: { label: 'Not sent', tone: 'text-danger' },
  check_failed: { label: "Couldn't check", tone: 'text-warning' },
};

const domainOf = (e: string) => e.split('@')[1] || '';
const inputClass =
  'w-full px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand';

export function PlacementTestDialog({ open, onClose, accounts }: { open: boolean; onClose: () => void; accounts: Account[] }) {
  const usable = accounts.filter((a) => a.is_active !== false && a.connection_status !== 'needs_reconnect');
  const [senderId, setSenderId] = useState('');
  const [seedIds, setSeedIds] = useState<string[]>([]);
  const [campaigns, setCampaigns] = useState<Array<{ id: string; name: string }>>([]);
  const [campaignId, setCampaignId] = useState('');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [tests, setTests] = useState<Test[]>([]);
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await fetch('/api/email/placement-tests', { cache: 'no-store' }).then((r) => r.json());
      if (!d.success) return;
      setSupported(Boolean(d.supported));
      setTests(d.tests || []);
    } catch {
      setError("Couldn't load earlier tests.");
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError('');
    void load();
    fetch('/api/email/campaigns')
      .then((r) => r.json())
      .then((d) => d.success && setCampaigns((d.campaigns || []).map((c: any) => ({ id: c.id, name: c.name }))))
      .catch(() => {});
  }, [open, load]);

  const sender = usable.find((a) => a.id === senderId) || usable[0];
  const seeds = usable.filter((a) => a.id !== sender?.id && (a.provider !== 'custom_imap_smtp' || a.imap_enabled !== false));
  const picked = seedIds.filter((id) => seeds.some((s) => s.id === id));

  const check = useCallback(async (id: string) => {
    setChecking(id);
    try {
      const res = await fetch(`/api/email/placement-tests/${id}/check`, { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.success) setTests((prev) => prev.map((t) => (t.id === id ? d.test : t)));
      else setError(d.error || "Couldn't check the inboxes.");
    } finally {
      setChecking(null);
    }
  }, []);

  // Mail takes a little while to arrive: keep looking for the newest test for a few minutes.
  const newest = tests[0];
  const stillWaiting =
    open && newest && newest.results.some((r) => r.folder === 'waiting') && Date.now() - Date.parse(newest.created_at) < 5 * 60_000;
  useEffect(() => {
    if (!stillWaiting || !newest) return;
    const timer = setTimeout(() => void check(newest.id), 15_000);
    return () => clearTimeout(timer);
  }, [stillWaiting, newest, check]);

  const run = async () => {
    if (!sender || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/email/placement-tests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senderId: sender.id, seedIds: picked, campaignId: campaignId || undefined, subject, text }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "The test didn't start.");
      setTests((prev) => [d.test, ...prev]);
    } catch (e: any) {
      setError(e?.message || "The test didn't start.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-w-xl bg-surface border border-tint/[0.08]">
        <DialogHeader>
          <DialogTitle className="text-sm font-semibold text-fg flex items-center gap-2">
            <MailSearch className="w-4 h-4 text-brand" />
            Inbox placement test
          </DialogTitle>
          <DialogDescription className="text-xs text-fg-3 leading-relaxed">
            Send one email to your own test inboxes and see where it lands. It shows what those inboxes did, not what
            every recipient will see. For the clearest answer, use inboxes on another domain (a personal Gmail or
            Outlook) that have never had mail from the sender.
          </DialogDescription>
        </DialogHeader>

        <div className="px-6 py-4 space-y-3 overflow-y-auto">
        {!supported ? (
          <p className="text-xs text-warning">Inbox placement tests aren&apos;t switched on for your account yet. Please contact support.</p>
        ) : usable.length < 2 ? (
          <p className="text-xs text-fg-2">Connect at least two inboxes: one to send from and one to test with.</p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <div className="text-[11px] text-fg-3">Send from</div>
              <Select value={sender?.id || ''} onValueChange={setSenderId} options={usable.map((a) => ({ value: a.id, label: a.email }))} />
            </div>
            <div className="space-y-1">
              <div className="text-[11px] text-fg-3">Test inboxes (up to 5)</div>
              <div className="max-h-32 overflow-y-auto rounded-lg border border-line divide-y divide-line">
                {seeds.map((a) => (
                  <label key={a.id} className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-fg cursor-pointer">
                    <Checkbox
                      checked={picked.includes(a.id)}
                      onCheckedChange={(on) =>
                        setSeedIds((prev) => (on ? [...prev, a.id].slice(-5) : prev.filter((x) => x !== a.id)))
                      }
                      ariaLabel={`Test with ${a.email}`}
                    />
                    <span className="truncate">{a.email}</span>
                    {sender && domainOf(a.email) === domainOf(sender.email) && (
                      <span className="ml-auto text-[10px] text-warning whitespace-nowrap">same domain, tells you little</span>
                    )}
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-[11px] text-fg-3">What to send</div>
              <Select
                value={campaignId}
                onValueChange={setCampaignId}
                options={[{ value: '', label: 'Write it here' }, ...campaigns.map((c) => ({ value: c.id, label: `First email of ${c.name}` }))]}
              />
              {!campaignId && (
                <>
                  <input value={subject} maxLength={MAX.subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" aria-label="Subject" className={inputClass} />
                  <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Message" aria-label="Message" className={`${inputClass} resize-y`} />
                </>
              )}
            </div>
            <button
              type="button"
              onClick={run}
              disabled={busy || picked.length === 0 || (!campaignId && (!subject.trim() || !text.trim()))}
              className="px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-semibold disabled:opacity-50"
            >
              {busy ? 'Sending...' : `Send test${picked.length ? ` to ${picked.length}` : ''}`}
            </button>
          </div>
        )}

        {error && <p className="text-xs text-danger">{error}</p>}

        {tests.length > 0 && (
          <div className="space-y-2 border-t border-line pt-3">
            {tests.map((t) => (
              <div key={t.id} className="rounded-lg border border-line p-2.5 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-fg truncate">{t.subject}</div>
                    <div className="text-[11px] text-fg-3 truncate">
                      From {t.sender_email} · {new Date(t.created_at).toLocaleString()}
                    </div>
                  </div>
                  {t.results.some((r) => ['waiting', 'check_failed'].includes(r.folder)) && (
                    <button
                      type="button"
                      onClick={() => check(t.id)}
                      disabled={checking === t.id}
                      className="inline-flex items-center gap-1 text-[11px] text-brand whitespace-nowrap disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${checking === t.id ? 'animate-spin' : ''}`} />
                      Check again
                    </button>
                  )}
                </div>
                {t.results.map((r) => (
                  <div key={r.account_id} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-fg-2 truncate">
                      {r.email}
                      {r.same_domain ? ' (same domain)' : ''}
                    </span>
                    <span className={`whitespace-nowrap font-medium ${FOLDER[r.folder]?.tone || 'text-fg-3'}`} title={r.error}>
                      {FOLDER[r.folder]?.label || r.folder}
                      {r.folder === 'inbox' && !r.sees_tabs ? ' (tabs not visible)' : ''}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
