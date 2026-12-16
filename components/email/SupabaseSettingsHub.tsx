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
const WorkspaceNotificationsSection = dynamic(
  () =>
    import('@/components/email/notifications/WorkspaceNotificationsSection').then(
      (m) => m.WorkspaceNotificationsSection
    ),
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
    <div className="w-full max-w-[1260px] mx-auto px-0 sm:px-1 min-w-0">
      <div className="flex flex-col lg:flex-row gap-6 items-start min-w-0">
        {/* Left Settings Sub-Nav (sticky >=1024px, horizontal tab strip below) */}
        <aside className="w-full lg:w-[240px] lg:sticky lg:top-4 shrink-0 rounded-xl border border-line bg-surface p-2 space-y-2 lg:space-y-1">
          <div className="px-2.5 py-1 flex items-center justify-between gap-2 text-[11.5px] font-medium text-fg-3">
            <span>Settings</span>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-2 border border-line text-[10px] font-mono text-fg-2 normal-case">
              Role: <span className="capitalize text-fg">{workspaceRole}</span>
              {workspaceRole === 'member' && (
                <InfoTooltip content="Requires Workspace Admin or Owner permission" />
              )}
            </span>
          </div>
          <nav
            aria-label="Settings sections"
            className="flex lg:flex-col gap-1.5 lg:gap-1 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0"
          >
            {SETTINGS_NAV.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectSection(item.id)}
                  className={`shrink-0 lg:w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 ${
                    active
                      ? 'bg-blue-600/15 text-brand border border-blue-500/30'
                      : 'text-fg-3 hover:text-fg hover:bg-surface-2 border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right Content Pane */}
        <div className="flex-1 min-w-0 w-full">
          {section === 'profile' && (
            <SupabaseProfileView
              onOpenSecurityModal={onOpenSecurityModal}
              onWorkspaceRenamed={onWorkspaceRenamed}
              onSignOut={onSignOut}
              onManageBilling={() => handleSelectSection('billing')}
            />
          )}

          {section === 'notifications' && (
            <WorkspaceNotificationsSection workspaceRole={workspaceRole} />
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
                <div className="inline-flex items-center gap-1 rounded-lg bg-surface border border-tint/[0.08] p-1">
                  <button
                    type="button"
                    onClick={() => setAuditSubTab('workspace')}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                      auditSubTab === 'workspace'
                        ? 'bg-brand-solid text-white'
                        : 'text-fg-3 hover:text-fg'
                    }`}
                  >
                    Workspace Audit Logs
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuditSubTab('security')}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                      auditSubTab === 'security'
                        ? 'bg-brand-solid text-white'
                        : 'text-fg-3 hover:text-fg'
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
              <div className="rounded-xl border border-line bg-surface p-8 text-center space-y-2">
                <History className="w-7 h-7 text-fg-3 mx-auto" />
                <p className="text-xs font-semibold text-fg">
                  Security Audit Logs Restricted
                </p>
                <p className="text-xs text-fg-3 max-w-md mx-auto">
                  Viewing workspace audit logs requires <strong className="text-fg">Admin</strong> or{' '}
                  <strong className="text-fg">Owner</strong> permission.
                </p>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
