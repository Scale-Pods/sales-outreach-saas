'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Select, InfoTooltip } from '@/components/email/ui';
import { Users, MailPlus, Copy, Trash2, CheckCircle2, Shield, AlertCircle, UserX } from 'lucide-react';
import type { WorkspaceRole } from '@/lib/email/workspace';

export function SupabaseTeamView({
  workspaceRole: propRole,
}: {
  workspaceRole?: WorkspaceRole;
} = {}) {
  const [members, setMembers] = useState<any[]>([]);
  const [invites, setInvites] = useState<any[]>([]);
  const [workspaceName, setWorkspaceName] = useState('Workspace');
  const [callerRole, setCallerRole] = useState<WorkspaceRole>(propRole || 'member');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('member');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (propRole) setCallerRole(propRole);
  }, [propRole]);

  const effectiveRole: WorkspaceRole = propRole || callerRole;
  const canManageTeam = effectiveRole === 'owner' || effectiveRole === 'admin';
  const canManageRoles = effectiveRole === 'owner';

  const fetchTeam = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/email/workspace/team');
      const data = await res.json();
      if (data.success) {
        setWorkspaceName(data.workspace?.name || 'Workspace');
        if (data.workspace_role || data.caller_role) {
          setCallerRole(data.workspace_role || data.caller_role);
        }
        setMembers(data.members || []);
        setInvites(data.invites || []);
      }
    } catch (err) {
      console.error('Failed loading team:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTeam();
  }, [fetchTeam]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim() || !canManageTeam) return;
    setNotice(null);
    const res = await fetch('/api/email/workspace/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
    });
    const data = await res.json();
    if (res.ok && data.success) {
      setInviteEmail('');
      setNotice({ type: 'success', text: `Invite created for ${data.invite.email}` });
      fetchTeam();
    } else {
      setNotice({ type: 'error', text: data.error || 'Failed to create invite' });
    }
  };

  const handleRevokeInvite = async (id: string) => {
    if (!canManageTeam) return;
    const res = await fetch(`/api/email/workspace/team?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setNotice({ type: 'error', text: data.error || 'Failed to revoke invite' });
      return;
    }
    setNotice({ type: 'success', text: 'Invite revoked.' });
    fetchTeam();
  };

  const handleChangeMemberRole = async (userId: string, nextRole: string) => {
    if (!canManageRoles) return;
    setNotice(null);
    const res = await fetch('/api/email/workspace/team', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId, role: nextRole }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      setNotice({ type: 'error', text: data.error || 'Failed to update role' });
      return;
    }
    setNotice({ type: 'success', text: 'Member role updated.' });
    fetchTeam();
  };

  const handleRemoveMember = async (userId: string, email: string) => {
    if (!canManageTeam) return;
    setNotice(null);
    const res = await fetch(`/api/email/workspace/team?userId=${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      setNotice({ type: 'error', text: data.error || 'Failed to remove member' });
      return;
    }
    setNotice({ type: 'success', text: `Removed ${email} from ${workspaceName}.` });
    fetchTeam();
  };

  return (
    <div className="space-y-6 animate-tab-enter">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-zinc-400">
          Workspace access controls &amp; teammate permissions for <strong className="text-zinc-200">{workspaceName}</strong>
        </div>
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#18181B] border border-[#27272A] text-[11px] font-medium text-zinc-300">
          <span>
            Role: <strong className="capitalize text-white">{effectiveRole}</strong>
          </span>
          {!canManageTeam && <InfoTooltip content="Requires Workspace Admin or Owner permission" />}
        </div>
      </div>

      {notice && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
            notice.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-950/40 border-rose-500/30 text-rose-300'
          }`}
        >
          {notice.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Invite Form (Owner & Admin) */}
      <div className="rounded-xl border border-[#27272A] bg-[#111113] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <MailPlus className="w-4 h-4 text-blue-400" />
              Invite Team Member to {workspaceName}
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Collaborate on Unibox threads, internal notes, and campaign execution.
            </p>
          </div>
          {!canManageTeam && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#18181B] border border-[#27272A] text-[11px] text-zinc-400">
              Admin / Owner only
              <InfoTooltip content="Requires Workspace Admin or Owner permission" />
            </span>
          )}
        </div>

        <form onSubmit={handleInvite} className="flex flex-wrap items-center gap-3">
          <input
            type="email"
            required
            disabled={!canManageTeam}
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder={canManageTeam ? 'teammate@company.com' : 'Only workspace admins or owners can invite members'}
            className="flex-1 min-w-[220px] px-3 py-2 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
          />
          <div className="w-36">
            <Select
              value={inviteRole}
              disabled={!canManageTeam}
              onValueChange={setInviteRole}
              options={[
                { value: 'member', label: 'Member' },
                { value: 'admin', label: 'Admin' },
              ]}
            />
          </div>
          <button
            type="submit"
            disabled={!canManageTeam}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white disabled:opacity-45 disabled:cursor-not-allowed"
          >
            Send Invite
          </button>
        </form>
      </div>

      {/* Members List */}
      <div className="rounded-xl border border-[#27272A] bg-[#111113] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#27272A] flex items-center justify-between">
          <span className="text-xs font-semibold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-zinc-400" />
            Workspace Members ({members.length})
          </span>
        </div>
        <div className="divide-y divide-[#27272A]">
          {loading && members.length === 0 ? (
            <div className="p-6 text-xs text-zinc-500 text-center">Loading members...</div>
          ) : (
            members.map((m) => (
              <div
                key={m.user_id}
                className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-zinc-100 truncate">{m.name || m.email}</div>
                  <div className="font-mono text-[11px] text-zinc-400 truncate">{m.email}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {canManageRoles && m.role !== 'owner' ? (
                    <div className="w-28">
                      <Select
                        value={m.role}
                        onValueChange={(next) => handleChangeMemberRole(m.user_id, next)}
                        options={[
                          { value: 'member', label: 'Member' },
                          { value: 'admin', label: 'Admin' },
                        ]}
                      />
                    </div>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-[#18181B] border border-[#27272A] text-[11px] capitalize text-zinc-300 inline-flex items-center gap-1">
                      <Shield className="w-3 h-3 text-blue-400" />
                      {m.role}
                    </span>
                  )}

                  {canManageTeam && m.role !== 'owner' && (
                    <button
                      type="button"
                      onClick={() => handleRemoveMember(m.user_id, m.email)}
                      className="p-1.5 rounded bg-[#18181B] border border-[#27272A] text-zinc-400 hover:text-rose-400 hover:border-rose-500/40 transition-colors"
                      title={`Remove ${m.email}`}
                      aria-label={`Remove ${m.email}`}
                    >
                      <UserX className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Pending Invites */}
      {invites.length > 0 && (
        <div className="rounded-xl border border-[#27272A] bg-[#111113] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#27272A] text-xs font-semibold text-white">
            Pending Invites ({invites.length})
          </div>
          <div className="divide-y divide-[#27272A]">
            {invites.map((inv) => (
              <div key={inv.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <span className="font-mono text-zinc-200">{inv.email}</span>
                  <span className="ml-2 px-2 py-0.5 rounded bg-[#18181B] border border-[#27272A] text-[10px] capitalize text-zinc-400">
                    {inv.role}
                  </span>
                </div>
                {canManageTeam && (
                  <div className="flex items-center gap-2">
                    {inv.token && (
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(`${window.location.origin}/invite/${inv.token}`);
                          setNotice({ type: 'success', text: 'Invite link copied to clipboard' });
                        }}
                        className="px-2.5 py-1 rounded bg-[#18181B] border border-[#27272A] text-zinc-300 hover:text-white inline-flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        Copy Link
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRevokeInvite(inv.id)}
                      className="p-1.5 rounded bg-[#18181B] border border-[#27272A] text-zinc-400 hover:text-rose-400"
                      title="Revoke Invite"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
