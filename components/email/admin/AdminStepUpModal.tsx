'use client';

import React, { useState } from 'react';
import { Loader2, ShieldCheck, X } from 'lucide-react';
import { createClient } from '@/lib/email/supabase/client';

interface AdminStepUpModalProps {
  open: boolean;
  actionLabel?: string;
  onClose: () => void;
  onVerified: () => Promise<void> | void;
}

export function AdminStepUpModal({
  open,
  actionLabel,
  onClose,
  onVerified,
}: AdminStepUpModalProps) {
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.trim().length < 6) return;
    try {
      setSubmitting(true);
      setError(null);
      const supabase = createClient();
      const { data: factorsData, error: listErr } = await supabase.auth.mfa.listFactors();
      if (listErr) throw listErr;
      const totp = (factorsData?.totp || []).find((f: any) => f.status === 'verified');
      if (!totp) {
        throw new Error('No verified TOTP factor found on this admin account.');
      }
      const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId: totp.id,
        code: code.trim(),
      });
      if (verifyErr) throw verifyErr;

      setCode('');
      await onVerified();
    } catch (err: any) {
      setError(err?.message || 'Step-up TOTP verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-[#101013] border border-white/[0.12] rounded-xl p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#2563EB]/15 border border-blue-500/30 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-blue-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-zinc-100 truncate">
                Step-Up TOTP Required
              </h3>
              <p className="text-[11px] text-zinc-400 truncate">
                {actionLabel || 'Re-verify your authenticator (<15m) to apply this write action.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-500 hover:text-zinc-200 p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="block text-[11px] font-medium text-zinc-300 mb-1">
              6-Digit Authenticator Code
            </label>
            <input
              type="text"
              inputMode="numeric"
              autoFocus
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder="000000"
              className="w-full bg-[#16161A] border border-white/[0.08] focus:border-blue-500 rounded-lg px-3 py-2 text-sm font-mono tracking-widest text-zinc-100 outline-none tabular-nums"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] text-xs text-zinc-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || code.length < 6}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Verify & Retry
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
