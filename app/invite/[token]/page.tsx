'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2, AlertTriangle, Loader2, ArrowRight } from 'lucide-react';

interface InvitePreview {
  id: string;
  workspace_id: string;
  workspace_name: string;
  email: string;
  role: string;
  expires_at: string;
}

export default function AcceptInvitePage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const token = params?.token || '';

  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    if (!token) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/email/workspace/team/accept?token=${encodeURIComponent(token)}`);
        const data = await res.json();
        if (!active) return;
        if (!res.ok || !data.success) {
          setError(data.error || 'Invite is invalid or expired.');
        } else {
          setInvite(data.invite);
        }
      } catch {
        if (active) setError('Could not verify workspace invite.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  const handleAccept = async () => {
    setAccepting(true);
    setError(null);
    try {
      const res = await fetch('/api/email/workspace/team/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (res.status === 401) {
        router.push(`/dashboard/email?redirect=${encodeURIComponent(`/invite/${token}`)}`);
        return;
      }
      if (!res.ok || !data.success) {
        setError(data.error || 'Failed to accept invite.');
        setAccepting(false);
        return;
      }
      setAccepted(true);
      setTimeout(() => router.push('/dashboard/email'), 1200);
    } catch {
      setError('Network error while accepting invite.');
      setAccepting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-[#101013] p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-lg bg-[#18181B] border border-white/[0.1] flex items-center justify-center overflow-hidden shrink-0">
            <img src="/brand/scalepods-icon.png" alt="ScalePods" className="w-7 h-7 object-contain" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-zinc-100">Workspace Invitation</h1>
            <p className="text-xs text-zinc-400">Join your team on ScalePods Sales Pod</p>
          </div>
        </div>

        {loading && (
          <div className="flex items-center gap-2 text-xs text-zinc-400 py-4">
            <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
            Verifying invitation...
          </div>
        )}

        {!loading && error && (
          <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3.5 flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
            <div className="space-y-2">
              <p className="text-xs text-red-200">{error}</p>
              <Link href="/dashboard/email" className="inline-block text-xs text-zinc-300 underline hover:text-white">
                Return to ScalePods
              </Link>
            </div>
          </div>
        )}

        {!loading && accepted && (
          <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3.5 flex items-center gap-2.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            <p className="text-xs text-emerald-200">
              Invite accepted! Redirecting to workspace...
            </p>
          </div>
        )}

        {!loading && invite && !accepted && (
          <div className="space-y-4">
            <div className="rounded-lg border border-zinc-800 bg-[#16161A] p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">Workspace</span>
                <span className="font-medium text-zinc-100">{invite.workspace_name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">Invited Email</span>
                <span className="font-mono text-zinc-200">{invite.email}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">Assigned Role</span>
                <span className="uppercase tracking-wider font-medium text-blue-400">{invite.role}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleAccept}
              disabled={accepting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-medium px-4 py-2.5 transition-colors"
            >
              {accepting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Joining Workspace...
                </>
              ) : (
                <>
                  Accept & Join Workspace
                  <ArrowRight className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
