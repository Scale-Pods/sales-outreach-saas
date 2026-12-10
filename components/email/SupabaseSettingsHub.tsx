'use client';

import React, { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { getUrlParam, setUrlParams } from '@/lib/email/url-state';
import {
  User,
  Bell,
  Users,
  Ban,
  Webhook,
  Activity,
  History,
  CreditCard,
} from 'lucide-react';
import { ConnectedAccount, OutreachLog } from '@/lib/email/types';
import type { SecurityAuditLog } from '@/components/email/ActivityLog';
import { InfoTooltip, KpiRowSkeleton, TableSkeleton, CardGridSkeleton } from '@/components/email/ui';
import type { WorkspaceRole } from '@/lib/email/workspace';

const SettingsSectionSkeleton = () => (
  <div className="space-y-4">
    <KpiRowSkeleton count={3} />
    <TableSkeleton rows={5} cols={4} />
  </div>
);

const SettingsBillingSkeleton = () => (
  <div className="space-y-4">
    <KpiRowSkeleton count={3} />
    <CardGridSkeleton cards={4} />
  </div>
);

const SupabaseProfileView = dynamic(
  () => import('@/components/email/SupabaseProfileView').then((m) => m.SupabaseProfileView),
  { ssr: false, loading: SettingsSectionSkeleton }
);
function BillingMovedRedirect() {
  useEffect(() => {
    window.location.assign('/dashboard/billing');
  }, []);
  return <SettingsBillingSkeleton />;
}

const SupabaseTeamView = dynamic(
  () => import('@/components/email/SupabaseTeamView').then((m) => m.SupabaseTeamView),
  { ssr: false, loading: SettingsSectionSkeleton }
);
const SupabaseBlocklistView = dynamic(
  () => import('@/components/email/SupabaseBlocklistView').then((m) => m.SupabaseBlocklistView),
  { ssr: false, loading: SettingsSectionSkeleton }
);
const SupabaseWebhooksView = dynamic(
  () => import('@/components/email/SupabaseWebhooksView').then((m) => m.SupabaseWebhooksView),
  { ssr: false, loading: SettingsSectionSkeleton }
);
const MailboxHealth = dynamic(
  () => import('@/components/email/MailboxHealth').then((m) => m.MailboxHealth),
  { ssr: false, loading: SettingsSectionSkeleton }
);
const ActivityLog = dynamic(
  () => import('@/components/email/ActivityLog').then((m) => m.ActivityLog),
  { ssr: false, loading: SettingsSectionSkeleton }
);
const WorkspaceAuditLogsView = dynamic(
  () => import('@/components/email/WorkspaceAuditLogsView').then((m) => m.WorkspaceAuditLogsView),
  { ssr: false, loading: SettingsSectionSkeleton }
);

export type SettingsSection =
  | 'profile'
  | 'billing'
  | 'notifications'
  | 'team'
  | 'blocklist'
  | 'webhooks'
  | 'health'
  | 'activity';

interface SupabaseSettingsHubProps {
  initialSection?: SettingsSection;
  accounts: ConnectedAccount[];
  logs: OutreachLog[];
  auditLogs: SecurityAuditLog[];
  auditTableReady: boolean;
  onRefreshLogs: () => void;
  isRefreshingLogs: boolean;
  onOpenSecurityModal: () => void;
  onWorkspaceRenamed?: (name: string) => void;
  onSignOut?: () => void;
  workspaceRole?: WorkspaceRole;
}

const SETTINGS_NAV: Array<{
  id: SettingsSection;
  label: string;
  icon: React.ElementType;
}> = [
  { id: 'profile', label: 'Account & Profile', icon: User },
  { id: 'billing', label: 'Billing & Plans', icon: CreditCard },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'team', label: 'Workspace & Team', icon: Users },
  { id: 'blocklist', label: 'Blocklist / DNC', icon: Ban },
  { id: 'webhooks', label: 'Webhooks & API', icon: Webhook },
  { id: 'health', label: 'Mailbox Health', icon: Activity },
  { id: 'activity', label: 'Audit Logs', icon: History },
];

export function SupabaseSettingsHub({
  initialSection = 'profile',
  accounts,
  logs,
  auditLogs,
  auditTableReady,
  onRefreshLogs,
  isRefreshingLogs,
  onOpenSecurityModal,
  onWorkspaceRenamed,
  onSignOut,
  workspaceRole = 'member',
}: SupabaseSettingsHubProps) {
  const canViewAuditLogs = workspaceRole === 'owner' || workspaceRole === 'admin';
  const searchParams = useSearchParams();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [auditSubTab, setAuditSubTab] = useState<'workspace' | 'security'>('workspace');

  useEffect(() => {
    const syncSection = () => {
      const urlSec = (getUrlParam('section') || searchParams.get('section')) as SettingsSection | null;
      if (urlSec && SETTINGS_NAV.some((n) => n.id === urlSec)) {
        setSection(urlSec);
      } else {
        setSection(initialSection);
      }
    };
    syncSection();
    window.addEventListener('popstate', syncSection);
    return () => window.removeEventListener('popstate', syncSection);
  }, [initialSection, searchParams]);

  const handleSelectSection = (next: SettingsSection) => {
    setSection(next);
    setUrlParams({ tab: 'settings', section: next }, { history: 'push' });
  };

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      {/* Left Settings Sub-Nav */}
      <aside className="w-full lg:w-56 shrink-0 rounded-xl border border-white/[0.08] bg-[#101013] p-2 space-y-1">
        <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          <span>Settings</span>
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#18181B] border border-[#27272A] text-[10px] font-mono text-zinc-300 normal-case">
            Role: <span className="capitalize text-white">{workspaceRole}</span>
            {workspaceRole === 'member' && (
              <InfoTooltip content="Requires Workspace Admin or Owner permission" />
            )}
          </span>
        </div>
        {SETTINGS_NAV.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectSection(item.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                active
                  ? 'bg-blue-600/15 text-blue-300 border border-blue-500/30'
                  : 'text-zinc-400 hover:text-white hover:bg-[#16161A] border border-transparent'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </aside>

      {/* Right Content Pane */}
      <div className="flex-1 min-w-0 w-full">
        {(section === 'profile' || section === 'notifications') && (
          <SupabaseProfileView
            onOpenSecurityModal={onOpenSecurityModal}
            onWorkspaceRenamed={onWorkspaceRenamed}
            onSignOut={onSignOut}
            onManageBilling={() => handleSelectSection('billing')}
          />
        )}

        {/* one Billing page for voice + email (app/dashboard/billing renders this same billing engine) */}
        {section === 'billing' && <BillingMovedRedirect />}

        {section === 'team' && (
          <div className="max-w-4xl">
            <SupabaseTeamView workspaceRole={workspaceRole} />
          </div>
        )}

        {section === 'blocklist' && <SupabaseBlocklistView workspaceRole={workspaceRole} />}

        {section === 'webhooks' && <SupabaseWebhooksView workspaceRole={workspaceRole} />}

        {section === 'health' && <MailboxHealth accounts={accounts} />}

        {section === 'activity' &&
          (canViewAuditLogs ? (
            <div className="space-y-4">
              <div className="inline-flex items-center gap-1 rounded-lg bg-[#101013] border border-white/[0.08] p-1">
                <button
                  type="button"
                  onClick={() => setAuditSubTab('workspace')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    auditSubTab === 'workspace'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Workspace Audit Logs
                </button>
                <button
                  type="button"
                  onClick={() => setAuditSubTab('security')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    auditSubTab === 'security'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Outreach &amp; Security Log
                </button>
              </div>
              {auditSubTab === 'workspace' ? (
                <WorkspaceAuditLogsView />
              ) : (
                <ActivityLog
                  logs={logs}
                  auditLogs={auditLogs}
                  auditTableReady={auditTableReady}
                  onRefresh={onRefreshLogs}
                  isRefreshing={isRefreshingLogs}
                />
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[#27272A] bg-[#111113] p-8 text-center space-y-2">
              <History className="w-7 h-7 text-zinc-500 mx-auto" />
              <p className="text-xs font-semibold text-zinc-200">
                Security Audit Logs Restricted
              </p>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                Viewing workspace audit logs requires <strong className="text-zinc-200">Admin</strong> or{' '}
                <strong className="text-zinc-200">Owner</strong> permission.
              </p>
            </div>
          ))}
      </div>
    </div>
  );
}
