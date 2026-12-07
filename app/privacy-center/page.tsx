'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ShieldCheck, ArrowLeft, CheckCircle2, AlertCircle, Loader2, Ban, Trash2, FileText } from 'lucide-react';

type RequestType = 'opt_out' | 'data_deletion' | 'data_access';

export default function PrivacyCenterPage() {
  const [email, setEmail] = useState('');
  const [requestType, setRequestType] = useState<RequestType>('opt_out');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    requestId: string;
    requestType: string;
    status: string;
    message: string;
    timestamp: string;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setReceipt(null);

    try {
      const res = await fetch('/api/email/privacy/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          request_type: requestType,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to submit privacy request');
      }
      setReceipt({
        requestId: data.requestId,
        requestType: data.requestType,
        status: data.status,
        message: data.message,
        timestamp: data.timestamp,
      });
      setEmail('');
    } catch (err: any) {
      setError(err?.message || 'Unable to process request right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex flex-col">
      <header className="border-b border-[#27272A] bg-[#09090B]">
        <div className="max-w-3xl mx-auto px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-xs text-white">
              S
            </div>
            <span className="text-sm font-semibold text-white tracking-tight">ScalePods Privacy & Opt-Out Center</span>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <Link href="/security" className="text-zinc-400 hover:text-white transition-colors">
              Trust & Security Center
            </Link>
            <Link
              href="/dashboard/email"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#111113] border border-[#27272A] hover:border-zinc-600 text-zinc-200 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Sign In
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-6 py-10 space-y-6">
        <div className="rounded-xl border border-[#27272A] bg-[#111113] p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-[11px] font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              GDPR / CCPA Self-Serve Rights
            </div>
            <h1 className="text-xl font-semibold text-white tracking-tight">
              Submit a Privacy, Opt-Out, or Data Deletion Request
            </h1>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Use this form to exercise your rights under GDPR, UK GDPR, and CCPA/CPRA. Opt-out and deletion
              requests immediately suppress your email address across active outreach sequences without disclosing
              workspace membership.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {receipt && (
            <div className="p-4 rounded-lg bg-emerald-950/30 border border-emerald-500/30 space-y-1.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Request Confirmed ({receipt.status})
              </div>
              <p className="text-zinc-300">{receipt.message}</p>
              <div className="text-[11px] text-zinc-400 font-mono pt-1">
                Reference ID: {receipt.requestId} · {new Date(receipt.timestamp).toLocaleString()}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <label className="block text-xs font-medium text-zinc-300">Request Type</label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => setRequestType('opt_out')}
                  className={`p-3 rounded-lg border text-left transition-colors ${
                    requestType === 'opt_out'
                      ? 'bg-blue-600/10 border-blue-500 text-white'
                      : 'bg-[#18181B] border-[#27272A] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Ban className="w-4 h-4 mb-1.5 text-blue-400" />
                  <div className="text-xs font-semibold">Do Not Contact</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">CCPA / GDPR Opt-Out</div>
                </button>

                <button
                  type="button"
                  onClick={() => setRequestType('data_deletion')}
                  className={`p-3 rounded-lg border text-left transition-colors ${
                    requestType === 'data_deletion'
                      ? 'bg-blue-600/10 border-blue-500 text-white'
                      : 'bg-[#18181B] border-[#27272A] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Trash2 className="w-4 h-4 mb-1.5 text-rose-400" />
                  <div className="text-xs font-semibold">Data Deletion</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">Right to Erasure</div>
                </button>

                <button
                  type="button"
                  onClick={() => setRequestType('data_access')}
                  className={`p-3 rounded-lg border text-left transition-colors ${
                    requestType === 'data_access'
                      ? 'bg-blue-600/10 border-blue-500 text-white'
                      : 'bg-[#18181B] border-[#27272A] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <FileText className="w-4 h-4 mb-1.5 text-emerald-400" />
                  <div className="text-xs font-semibold">Data Access</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">Subject Access Request</div>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="privacy-email" className="block text-xs font-medium text-zinc-300">
                Email Address
              </label>
              <input
                id="privacy-email"
                type="email"
                required
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-blue-500"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !email.trim()}
              className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {submitting ? 'Processing Request...' : 'Submit Privacy Request'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
