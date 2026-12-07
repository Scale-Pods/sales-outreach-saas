'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import DOMPurify from 'isomorphic-dompurify';
import { ShieldAlert, ShieldCheck, Loader2, ArrowLeft, KeyRound } from 'lucide-react';
import { createClient } from '@/lib/email/supabase/client';

interface AdminMfaGateProps {
  mode: 'mfa_required' | 'step_up_required' | 'forbidden';
  userEmail?: string | null;
  errorMessage?: string | null;
}

export function AdminMfaGate({ mode, userEmail, errorMessage }: AdminMfaGateProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(mode !== 'forbidden');
  const [factors, setFactors] = useState<Array<{ id: string; friendly_name?: string }>>([]);
  const [enrollData, setEnrollData] = useState<{ id: string; qr_code: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (mode === 'forbidden') return;
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const supabase = createClient();
        const { data, error } = await supabase.auth.mfa.listFactors();
        if (error) throw error;
        if (!cancelled) {
          setFactors((data?.totp || []).filter((f: any) => f.status === 'verified'));
        }
      } catch (err: any) {
        if (!cancelled) setErrMsg(err?.message || 'Failed to load MFA factors');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const handleEnroll = async () => {
    try {
      setSubmitting(true);
      setErrMsg(null);
      const supabase = createClient();
      const { data: existing } = await supabase.auth.mfa.listFactors();
      const unverifiedTotp = (existing?.all || []).filter(
        (f: any) => f.factor_type === 'totp' && f.status === 'unverified'
      );
      for (const stale of unverifiedTotp) {
        try {
          await supabase.auth.mfa.unenroll({ factorId: stale.id });
        } catch {}
      }
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'ScalePods Ops Authenticator',
      });
      if (error) throw error;
      setEnrollData({
        id: data.id,
        qr_code: data.totp.qr_code,
        secret: data.totp.secret,
      });
    } catch (err: any) {
      setErrMsg(err?.message || 'Failed to start TOTP setup');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetFactorId = enrollData?.id || factors[0]?.id;
    if (!targetFactorId || !code.trim()) return;
    try {
      setSubmitting(true);
      setErrMsg(null);
      const supabase = createClient();
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: targetFactorId,
        code: code.trim(),
      });
      if (error) throw error;
      setCode('');
      setEnrollData(null);
      router.refresh();
    } catch (err: any) {
      setErrMsg(err?.message || 'Invalid verification code');
    } finally {
      setSubmitting(false);
    }
  };

  if (mode === 'forbidden') {
    return (
      <div className="min-h-screen bg-[#09090B] text-zinc-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-[#101013] border border-white/[0.08] rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-red-500/10 border border-red-500/20 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4 text-red-400" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-zinc-100">Access Denied</h1>
              <p className="text-xs text-zinc-400 truncate">
                {userEmail || 'Signed-in account'} is not an active platform administrator.
              </p>
            </div>
          </div>
          {errorMessage && (
            <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
              {errorMessage}
            </p>
          )}
          <div className="pt-2">
            <Link
              href="/dashboard/email"
              className="inline-flex items-center gap-2 text-xs font-medium text-zinc-300 hover:text-white bg-[#16161A] border border-white/[0.08] rounded-lg px-3.5 py-2 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Workspace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-[#101013] border border-white/[0.08] rounded-xl p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-600/15 border border-blue-500/25 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-blue-400" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-zinc-100">
              {mode === 'step_up_required' ? 'Step-Up MFA Verification' : 'AAL2 MFA Verification Required'}
            </h1>
            <p className="text-xs text-zinc-400 truncate">
              Enter your authenticator TOTP code to unlock the Ops Plane.
            </p>
          </div>
        </div>

        {errMsg && (
          <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
            {errMsg}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-8 text-zinc-400 text-xs gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            Checking enrolled TOTP factors...
          </div>
        ) : factors.length > 0 || enrollData ? (
          <form onSubmit={handleVerify} className="space-y-4">
            {enrollData && (
              <div className="space-y-3 bg-[#16161A] border border-white/[0.08] rounded-lg p-4">
                <p className="text-xs text-zinc-300">Scan QR code in your authenticator app:</p>
                {enrollData.qr_code.startsWith('data:image/') ? (
                  <div className="bg-white p-2 rounded-md w-40 h-40 mx-auto flex items-center justify-center">
                    <img
                      src={enrollData.qr_code}
                      alt="Authenticator QR Code"
                      className="w-full h-full object-contain"
                    />
                  </div>
                ) : (
                  <div
                    className="bg-white p-2 rounded-md w-40 h-40 mx-auto flex items-center justify-center [&>svg]:w-full [&>svg]:h-full"
                    dangerouslySetInnerHTML={{
                      __html: DOMPurify.sanitize(enrollData.qr_code, { USE_PROFILES: { svg: true } }),
                    }}
                  />
                )}
                <div className="text-[11px] font-mono text-zinc-400 break-all text-center select-all">
                  {enrollData.secret}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">6-digit TOTP Code</label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="w-full bg-[#16161A] border border-white/[0.08] focus:border-blue-500 rounded-lg px-3 py-2 text-sm font-mono tracking-widest text-zinc-100 outline-none tabular-nums"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <Link
                href="/dashboard/email"
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </Link>
              <button
                type="submit"
                disabled={submitting || code.length < 6}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Verify & Continue
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-zinc-400">
              No verified TOTP authenticator is enrolled on {userEmail || 'your account'}.
            </p>
            <div className="flex items-center justify-between gap-3">
              <Link
                href="/dashboard/email"
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </Link>
              <button
                type="button"
                onClick={handleEnroll}
                disabled={submitting}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Enroll TOTP Factor
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
