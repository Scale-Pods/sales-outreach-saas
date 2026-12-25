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
  ArrowUpRight,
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

/** Sections that moved to the workspace-wide Settings page (one place for every channel). */
const MOVED_SECTIONS: Partial<Record<SettingsSection, string>> = {
  profile: '/dashboard/settings#profile',
  notifications: '/dashboard/settings#notifications',
  team: '/dashboard/settings#team',
  webhooks: '/dashboard/settings#api',
  billing: '/dashboard/billing',
};

function MovedRedirect({ to }: { to: string }) {
  useEffect(() => {
    window.location.assign(to);
  }, [to]);
  return <SettingsBillingSkeleton />;
}

const SupabaseBlocklistView = dynamic(
  () => import('@/components/email/SupabaseBlocklistView').then((m) => m.SupabaseBlocklistView),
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
  /** Kept for callers; account settings moved to /dashboard/settings. */
  onOpenSecurityModal?: () => void;
  onWorkspaceRenamed?: (name: string) => void;
  onSignOut?: () => void;
  workspaceRole?: WorkspaceRole;
}

/** Email-only settings. Account, team, notifications, webhooks and billing live in /dashboard/settings. */
const SETTINGS_NAV: Array<{
  id: SettingsSection;
  label: string;
  icon: React.ElementType;
}> = [
  { id: 'blocklist', label: 'Blocklist', icon: Ban },
  { id: 'health', label: 'Mailbox Health', icon: Activity },
  { id: 'activity', label: 'Audit Logs', icon: History },
];

const WORKSPACE_LINKS: Array<{ label: string; href: string; icon: React.ElementType }> = [
  { label: 'Account & profile', href: '/dashboard/settings#profile', icon: User },
  { label: 'Team', href: '/dashboard/settings#team', icon: Users },
  { label: 'Notifications', href: '/dashboard/settings#notifications', icon: Bell },
  { label: 'Webhooks & API', href: '/dashboard/settings#api', icon: Webhook },
  { label: 'Billing', href: '/dashboard/billing', icon: CreditCard },
];

export function SupabaseSettingsHub({
  initialSection = 'blocklist',
  accounts,
  logs,
  auditLogs,
  auditTableReady,
  onRefreshLogs,
  isRefreshingLogs,
  workspaceRole = 'member',
}: SupabaseSettingsHubProps) {
  const canViewAuditLogs = workspaceRole === 'owner' || workspaceRole === 'admin';
  const searchParams = useSearchParams();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [auditSubTab, setAuditSubTab] = useState<'workspace' | 'security'>('workspace');

  useEffect(() => {
    const syncSection = () => {
      const urlSec = (getUrlParam('section') || searchParams.get('section')) as SettingsSection | null;
      if (urlSec && (SETTINGS_NAV.some((n) => n.id === urlSec) || MOVED_SECTIONS[urlSec])) {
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
                  className={`shrink-0 lg:w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 ${
                    active
                      ? 'bg-brand/15 text-brand border border-transparent'
                      : 'text-fg-3 hover:text-fg hover:bg-surface-2 border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
          <div className="hidden lg:block border-t border-line mt-2 pt-2 space-y-1">
            <p className="px-2.5 pt-1 pb-0.5 text-[11px] font-medium text-fg-3">Workspace settings</p>
            {WORKSPACE_LINKS.map((item) => {
              const Icon = item.icon;
              return (
                <a
                  key={item.href}
                  href={item.href}
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-xs font-medium text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="flex-1">{item.label}</span>
                  <ArrowUpRight className="w-3 h-3 opacity-60" />
                </a>
              );
            })}
          </div>
        </aside>

        {/* Right Content Pane */}
        <div className="flex-1 min-w-0 w-full">
          {MOVED_SECTIONS[section] && <MovedRedirect to={MOVED_SECTIONS[section]!} />}

          {section === 'blocklist' && <SupabaseBlocklistView workspaceRole={workspaceRole} />}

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
