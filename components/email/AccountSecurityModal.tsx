'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import DOMPurify from 'isomorphic-dompurify';
import { ShieldCheck, Smartphone, LogOut, X, CheckCircle2, AlertCircle, Loader2, Trash2, Download, ExternalLink } from 'lucide-react';
import { createClient } from '@/lib/email/supabase/client';

import { InfoTooltip } from '@/components/email/ui';
import type { WorkspaceRole } from '@/lib/email/workspace';

interface AccountSecurityModalProps {
  isOpen: boolean;
  onClose: () => void;
  userEmail: string | null;
  workspaceName?: string;
  workspaceRole?: WorkspaceRole;
}

export function AccountSecurityModal({
  isOpen,
  onClose,
  userEmail,
  workspaceName = 'My Workspace',
  workspaceRole = 'member',
}: AccountSecurityModalProps) {
  const canExportWorkspace = workspaceRole === 'owner' || workspaceRole === 'admin';
  const canDeleteWorkspace = workspaceRole === 'owner';
  const [loading, setLoading] = useState(false);
  const [totpFactors, setTotpFactors] = useState<any[]>([]);
  const [enrollData, setEnrollData] = useState<{
    id: string;
    qr_code: string;
    secret: string;
  } | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingWorkspace, setDeletingWorkspace] = useState(false);

  const loadFactors = async () => {
    try {
      setLoading(true);
      const supabase = createClient();
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) throw error;
      setTotpFactors((data?.totp || []).filter((f: any) => f.status === 'verified'));
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to load 2FA status' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setStatusMsg(null);
      setEnrollData(null);
      setVerifyCode('');
      loadFactors();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleStartEnroll = async () => {
    try {
      setLoading(true);
      setStatusMsg(null);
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
        friendlyName: 'ScalePods Authenticator',
      });
      if (error) throw error;
      setEnrollData({
        id: data.id,
        qr_code: data.totp.qr_code,
        secret: data.totp.secret,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Could not start 2FA enrollment' });
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollData || !verifyCode.trim()) return;
    try {
      setLoading(true);
      setStatusMsg(null);
      const supabase = createClient();
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: enrollData.id,
        code: verifyCode.trim(),
      });
      if (error) throw error;
      setEnrollData(null);
      setVerifyCode('');
      setStatusMsg({ type: 'success', text: 'Two-Factor Authentication (TOTP) enabled.' });
      await loadFactors();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Invalid verification code' });
    } finally {
      setLoading(false);
    }
  };

  const handleUnenroll = async (factorId: string) => {
    try {
      setLoading(true);
      setStatusMsg(null);
      const supabase = createClient();
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      if (error) throw error;
      setStatusMsg({ type: 'success', text: 'Two-Factor Authentication removed.' });
      await loadFactors();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Failed to remove 2FA factor' });
    } finally {
      setLoading(false);
    }
  };

  const handleSignOutAllDevices = async () => {
    try {
      setSigningOutAll(true);
      const res = await fetch('/api/email/auth/signout-all', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to sign out of all devices');
      }
      window.location.href = '/dashboard/email';
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Sign out failed' });
      setSigningOutAll(false);
    }
  };

  const handleExportWorkspace = () => {
    window.location.href = '/api/email/workspace/export';
  };

  const handleDeleteWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleteConfirmText.trim() !== workspaceName) return;
    try {
      setDeletingWorkspace(true);
      setStatusMsg(null);
      const res = await fetch('/api/email/workspace/delete', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmName: deleteConfirmText.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to delete workspace');
      }
      window.location.href = '/dashboard/email';
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Workspace deletion failed' });
      setDeletingWorkspace(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-lg rounded-xl border border-[#27272A] bg-[#111113] shadow-2xl animate-modal-enter">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#27272A]">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Account Security & Sessions</h2>
              <p className="text-[11px] text-zinc-400 font-mono">{userEmail || 'Authenticated User'}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#18181B] transition-colors"
            aria-label="Close security modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {statusMsg && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                statusMsg.type === 'success'
                  ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
              }`}
            >
              {statusMsg.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          {/* Two-Factor Authentication (TOTP) */}
          <div className="rounded-lg border border-[#27272A] bg-[#18181B] p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-4 h-4 text-zinc-400" />
                <div>
                  <div className="text-xs font-semibold text-white">Two-Factor Authentication (TOTP)</div>
                  <div className="text-[11px] text-zinc-400">
                    Protect your workspace with an authenticator app (Google Authenticator, 1Password, Authy).
                  </div>
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-medium uppercase tracking-wider shrink-0 ${
                  totpFactors.length > 0
                    ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                    : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                }`}
              >
                {totpFactors.length > 0 ? 'Enabled' : 'Disabled'}
              </span>
            </div>

            {totpFactors.length > 0 ? (
              <div className="space-y-2 pt-1">
                {totpFactors.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#111113] border border-[#27272A] text-xs"
                  >
                    <span className="text-zinc-200 font-medium">{f.friendly_name || 'Authenticator App'}</span>
                    <button
                      onClick={() => handleUnenroll(f.id)}
                      disabled={loading}
                      className="inline-flex items-center gap-1 text-[11px] text-rose-400 hover:text-rose-300 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Disable
                    </button>
                  </div>
                ))}
              </div>
            ) : enrollData ? (
              <form onSubmit={handleVerifyEnroll} className="space-y-3 pt-2 border-t border-[#27272A]">
                <div className="flex items-center gap-4">
                  {enrollData.qr_code.startsWith('data:image/') ? (
                    <div className="bg-white p-2 rounded-lg shrink-0 w-36 h-36 flex items-center justify-center">
                      <img
                        src={enrollData.qr_code}
                        alt="Authenticator QR Code"
                        className="w-full h-full object-contain"
                      />
                    </div>
                  ) : (
                    <div
                      className="bg-white p-2 rounded-lg shrink-0"
                      dangerouslySetInnerHTML={{
                        __html: DOMPurify.sanitize(enrollData.qr_code, {
                          USE_PROFILES: { svg: true, svgFilters: true },
                        }),
                      }}
                    />
                  )}
                  <div className="space-y-1.5 text-[11px] text-zinc-400 min-w-0">
                    <p className="text-zinc-200 font-medium">1. Scan this QR code in your authenticator app.</p>
                    <p>Or enter secret manually:</p>
                    <code className="block px-2 py-1 rounded bg-[#111113] border border-[#27272A] text-zinc-300 font-mono text-[10px] break-all">
                      {enrollData.secret}
                    </code>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="Enter 6-digit code"
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value)}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[#111113] border border-[#27272A] text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={loading || verifyCode.trim().length < 6}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-50"
                  >
                    {loading ? 'Verifying...' : 'Verify & Enable'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="pt-1">
                <button
                  onClick={handleStartEnroll}
                  disabled={loading}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Enable Authenticator App (2FA)
                </button>
              </div>
            )}
          </div>

          {/* Global Session Termination */}
          <div className="rounded-lg border border-[#27272A] bg-[#18181B] p-4 flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-white">Active Sessions</div>
              <div className="text-[11px] text-zinc-400">
                Immediately revoke all active browser & API sessions across every device.
              </div>
            </div>
            <button
              onClick={handleSignOutAllDevices}
              disabled={signingOutAll}
              className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs font-medium text-rose-300 transition-colors shrink-0 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              {signingOutAll ? 'Signing out...' : 'Log out all devices'}
            </button>
          </div>

          {/* Data Export & Delete Upon Leaving */}
          <div className="rounded-lg border border-[#27272A] bg-[#18181B] p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold text-white">Workspace Data Portability & Disposal</div>
                <div className="text-[11px] text-zinc-400">
                  Export non-secret workspace records or permanently purge this workspace &amp; all encrypted tokens.
                </div>
              </div>
              {canExportWorkspace ? (
                <button
                  type="button"
                  onClick={handleExportWorkspace}
                  className="px-3 py-1.5 rounded-lg bg-[#111113] hover:bg-[#27272A] border border-[#27272A] text-xs font-medium text-zinc-200 transition-colors shrink-0 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export JSON
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#111113] border border-[#27272A] text-[11px] text-zinc-500 shrink-0">
                  Export JSON
                  <InfoTooltip content="Requires Workspace Admin or Owner permission" />
                </span>
              )}
            </div>

            {!canDeleteWorkspace ? (
              <div className="pt-2 border-t border-[#27272A] flex items-center justify-between text-[11px] text-zinc-500">
                <span>Workspace: <strong className="text-zinc-300">{workspaceName}</strong></span>
                <span className="inline-flex items-center gap-1 text-zinc-500">
                  Delete Workspace (Owner only)
                  <InfoTooltip content="Requires Workspace Owner permission" />
                </span>
              </div>
            ) : !showDeleteConfirm ? (
              <div className="pt-2 border-t border-[#27272A] flex items-center justify-between">
                <span className="text-[11px] text-zinc-500">Workspace: <strong className="text-zinc-300">{workspaceName}</strong></span>
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirm(true)}
                  className="text-[11px] text-rose-400 hover:text-rose-300 font-medium inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  Delete Workspace & Purge Data
                </button>
              </div>
            ) : (
              <form onSubmit={handleDeleteWorkspace} className="pt-2 border-t border-[#27272A] space-y-2">
                <p className="text-[11px] text-rose-300">
                  Type <strong className="font-mono text-white">{workspaceName}</strong> to permanently delete this workspace and purge all connected OAuth/SMTP credentials:
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder={workspaceName}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[#111113] border border-rose-500/40 text-xs text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeleteConfirm(false);
                      setDeleteConfirmText('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-[#27272A] text-xs text-zinc-400 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={deletingWorkspace || deleteConfirmText.trim() !== workspaceName}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white disabled:opacity-50"
                  >
                    {deletingWorkspace ? 'Purging...' : 'Confirm Delete'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="flex items-center justify-between text-[11px] text-zinc-500 pt-1">
            <Link href="/security" target="_blank" className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1">
              Trust & Security Center <ExternalLink className="w-3 h-3" />
            </Link>
            <Link href="/privacy-center" target="_blank" className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1">
              GDPR / CCPA Privacy Center <ExternalLink className="w-3 h-3" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
