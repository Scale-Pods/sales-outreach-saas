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
import { Tabs } from '@/components/saas/ui';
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
  icon: React.ComponentType<{ className?: string }>;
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
      <div className="space-y-5 min-w-0">
        {/* Header, the other settings pages, and the sections of this one */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pb-1">
            <h2 className="flex items-center gap-2 text-[17px] font-semibold text-fg">
              Settings
              {workspaceRole === 'member' && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-2 text-[11px] font-medium text-fg-2">
                  Member
                  <InfoTooltip content="Only the workspace owner or an admin can change these" />
                </span>
              )}
            </h2>
            <nav aria-label="Workspace settings" className="hidden lg:flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-[11px] font-medium text-fg-4">Workspace settings</span>
              {WORKSPACE_LINKS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="inline-flex items-center gap-1 text-xs font-medium text-fg-3 hover:text-fg transition-colors"
                >
                  {item.label}
                  <ArrowUpRight className="w-3 h-3 opacity-60" />
                </a>
              ))}
            </nav>
          </div>
          <Tabs
            variant="line"
            value={section}
            onChange={handleSelectSection}
            tabs={SETTINGS_NAV.map((item) => ({ value: item.id, label: item.label, icon: item.icon }))}
          />
        </div>

        <div className="min-w-0 w-full">
          {MOVED_SECTIONS[section] && <MovedRedirect to={MOVED_SECTIONS[section]!} />}

          {section === 'blocklist' && <SupabaseBlocklistView workspaceRole={workspaceRole} />}

          {section === 'health' && <MailboxHealth accounts={accounts} />}

          {section === 'activity' &&
            (canViewAuditLogs ? (
              <div className="space-y-4">
                <Tabs
                  variant="line"
                  value={auditSubTab}
                  onChange={setAuditSubTab}
                  tabs={[
                    { value: 'workspace', label: 'Workspace Audit Logs' },
                    { value: 'security', label: 'Outreach & Security Log' },
                  ]}
                />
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
              <div className="py-10 text-center space-y-2">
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
