'use client';

import { useDateRange } from "@/components/ui/date-range-picker";
import React, { useState, useEffect, useCallback, Suspense } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SecurityAuditLog } from '@/components/email/ActivityLog';
import type { VerificationJobRecord } from '@/components/email/VerificationResultsModal';
import { useAiCopilot } from '@/components/email/AiCopilotContext';
import {
  EmailGuideProvider,
  EmailSetupGuide,
  EmailSetupGuideHeaderPill,
} from '@/components/email/EmailSetupGuide';
import type { ActiveCampaignSummary } from '@/lib/email/ai-ops-agent';
import type { SettingsSection } from '@/components/email/SupabaseSettingsHub';
import {
  ScalePodsSignalRadar,
  ScalePodsCheckDraw,
  ScalePodsVerificationSweep,
} from '@/components/email/ui/animations';
import {
  TabErrorBoundary,
  KpiRowSkeleton,
  TableSkeleton,
  SplitPaneSkeleton,
  CardGridSkeleton,
} from '@/components/email/ui';
import { cachedFetchJson } from '@/lib/email/client-cache';
import { resolveDeepLinkWorkspaceDecision } from '@/lib/email/url-safety';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { logout as appLogout } from '@/app/actions/auth';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const jetbrainsMono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

const DynamicSkeleton = () => (
  <div className="space-y-4">
    <KpiRowSkeleton count={4} />
    <TableSkeleton rows={5} cols={4} />
  </div>
);

const DynamicSplitSkeleton = () => <SplitPaneSkeleton />;
const DynamicCardsSkeleton = () => (
  <div className="space-y-4">
    <KpiRowSkeleton count={4} />
    <CardGridSkeleton cards={4} />
  </div>
);

const SupabaseEmailAccountsView = dynamic(
  () => import('@/components/email/SupabaseEmailAccountsView').then((m) => m.SupabaseEmailAccountsView),
  { ssr: false, loading: DynamicSkeleton }
);
const SupabaseCampaignsView = dynamic(
  () => import('@/components/email/SupabaseCampaignsView').then((m) => m.SupabaseCampaignsView),
  { ssr: false, loading: DynamicSkeleton }
);
const SupabaseUniboxView = dynamic(
  () => import('@/components/email/SupabaseUniboxView').then((m) => m.SupabaseUniboxView),
  { ssr: false, loading: DynamicSplitSkeleton }
);
const SupabaseCrmView = dynamic(
  () => import('@/components/email/SupabaseCrmView').then((m) => m.SupabaseCrmView),
  { ssr: false, loading: DynamicCardsSkeleton }
);
const SupabaseAiSettingsView = dynamic(
  () => import('@/components/email/SupabaseAiSettingsView'),
  { ssr: false, loading: DynamicSkeleton }
);
const SupabaseLeadsCrmView = dynamic(
  () => import('@/components/email/SupabaseLeadsCrmView').then((m) => m.SupabaseLeadsCrmView),
  { ssr: false, loading: DynamicSkeleton }
);
const AccountSecurityModal = dynamic(
  () => import('@/components/email/AccountSecurityModal').then((m) => m.AccountSecurityModal),
  { ssr: false }
);

const SupabaseReportsView = dynamic(
  () => import('@/components/email/SupabaseReportsView').then((m) => m.SupabaseReportsView),
  { ssr: false, loading: DynamicSkeleton }
);
const SupabaseAgentsView = dynamic(
  () => import('@/components/email/SupabaseAgentsView').then((m) => m.SupabaseAgentsView),
  { ssr: false, loading: DynamicSkeleton }
);
const SupabaseSettingsHub = dynamic(
  () => import('@/components/email/SupabaseSettingsHub').then((m) => m.SupabaseSettingsHub),
  { ssr: false, loading: DynamicSkeleton }
);
const VerificationResultsModal = dynamic(
  () => import('@/components/email/VerificationResultsModal').then((m) => m.VerificationResultsModal),
  { ssr: false }
);
import { Popover, PopoverTrigger, PopoverContent, Select, InfoTooltip } from '@/components/email/ui';
import type { WorkspaceRole, WorkspaceSummary } from '@/lib/email/workspace';
import { ConnectedAccount, OutreachLog } from '@/lib/email/types';
import { getUrlParam, setUrlParams } from '@/lib/email/url-state';
import {
  Inbox,
  Send,
  Mail,
  Activity,
  History,
  CheckCircle2,
  AlertCircle,
  X,
  Zap,
  Ban,
  Webhook as WebhookIcon,
  LogOut,
  Building2,
  User,
  Shield,
  BarChart3,
  Users,
  Menu,
  Bot,
  Brain,
  Settings,
  HelpCircle,
  Pin,
  PinOff,
  Bell,
  Coins,
  ShieldCheck,
  Loader2,
  Briefcase,
  Search,
  LifeBuoy,
} from 'lucide-react';

type TabView =
  | 'fleet'
  | 'campaigns'
  | 'leads'
  | 'unibox'
  | 'crm'
  | 'reports'
  | 'agents'
  | 'ai-settings'
  | 'settings';

const SETTINGS_TAB_MAP: Record<string, SettingsSection> = {
  profile: 'profile',
  notifications: 'notifications',
  team: 'team',
  blocklist: 'blocklist',
  webhooks: 'webhooks',
  health: 'health',
  activity: 'activity',
  audit: 'activity',
  billing: 'billing',
  settings: 'blocklist',
};

const CORE_TABS: TabView[] = [
  'fleet',
  'campaigns',
  'leads',
  'unibox',
  'crm',
  'reports',
  'agents',
  'ai-settings',
  'settings',
];

const VALID_SETTINGS_SECTIONS: SettingsSection[] = [
  'profile',
  'billing',
  'notifications',
  'team',
  'blocklist',
  'webhooks',
  'health',
  'activity',
];

function DashboardContent() {
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<TabView>(() => {
    const t = searchParams.get('tab') || getUrlParam('tab');
    if (t && SETTINGS_TAB_MAP[t]) return 'settings';
    if (t && CORE_TABS.includes(t as TabView)) return t as TabView;
    return 'fleet';
  });

  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [logs, setLogs] = useState<OutreachLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLog[]>([]);
  const [auditTableReady, setAuditTableReady] = useState(true);
  const [isSecurityModalOpen, setIsSecurityModalOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  // Detect expired Supabase session (HTTP 401 with error === 'Unauthorized') without discarding unsaved form/modal state
  // On a wide screen the Unibox's workspace, guide and account controls sit in the app's top bar.
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (activeTab !== 'unibox') {
      setHeaderSlot(null);
      return;
    }
    const wide = window.matchMedia('(min-width: 1280px)');
    const place = () => setHeaderSlot(wide.matches ? document.getElementById('sp-page-actions') : null);
    place();
    wide.addEventListener('change', place);
    return () => wide.removeEventListener('change', place);
  }, [activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.fetch !== 'function') return;
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await origFetch(input, init);
      try {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const isInternalApi =
          urlStr.startsWith('/api/email/') ||
          urlStr.startsWith(`${window.location.origin}/api/email/`);
        if (
          res.status === 401 &&
          isInternalApi &&
          !urlStr.includes('/api/email/email-accounts/connect')
        ) {
          const cloned = res.clone();
          const data = await cloned.json().catch(() => null);
          if (data?.error === 'Unauthorized') {
            setSessionExpired(true);
          }
        }
      } catch {}
      return res;
    };
    return () => {
      window.fetch = origFetch;
    };
  }, []);
  const { setPageContext, registerEmailTabNavigator } = useAiCopilot();
  const [sidebarPinned, setSidebarPinned] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(() => {
    const t = searchParams.get('tab') || getUrlParam('tab');
    if (t && SETTINGS_TAB_MAP[t]) return SETTINGS_TAB_MAP[t];
    const sec = searchParams.get('section') || getUrlParam('section');
    if (sec && VALID_SETTINGS_SECTIONS.includes(sec as SettingsSection)) {
      return sec as SettingsSection;
    }
    return 'blocklist';
  });

  const navigateToTab = (tab: TabView, section?: SettingsSection) => {
    const nextSection = tab === 'settings' ? section || settingsSection : undefined;
    if (nextSection) setSettingsSection(nextSection);
    setActiveTab(tab);
    setUrlParams(
      {
        tab,
        section: tab === 'settings' ? nextSection || 'blocklist' : null,
        campaignId: tab === 'campaigns' ? undefined : null,
        ctab: tab === 'campaigns' ? undefined : null,
        thread: tab === 'unibox' ? undefined : null,
        agentId: tab === 'agents' ? undefined : null,
      },
      { history: 'push' }
    );
  };
  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  const [verificationJobs, setVerificationJobs] = useState<VerificationJobRecord[]>([]);
  const [reviewJob, setReviewJob] = useState<VerificationJobRecord | null>(null);
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);
  const [activeCampaignContext, setActiveCampaignContext] = useState<{
    campaignId: string | null;
    campaignName: string | null;
    campaignStatus: string | null;
    subTab: 'editor' | 'leads' | 'subsequences' | 'settings' | 'analytics' | null;
    stepOrder: number | null;
    campaignSummary?: ActiveCampaignSummary | null;
  }>({
    campaignId: null,
    campaignName: null,
    campaignStatus: null,
    subTab: null,
    stepOrder: null,
    campaignSummary: null,
  });
  const [activeThreadKey, setActiveThreadKey] = useState<string | null>(null);

  // Sync live Email workspace & active sub-view into the global Unified AI Copilot context
  useEffect(() => {
    setPageContext({
      channel: 'email',
      currentView: activeTab,
      activeCampaignId:
        activeTab === 'campaigns' ? activeCampaignContext.campaignId || activeCampaignId : null,
      activeCampaignName: activeTab === 'campaigns' ? activeCampaignContext.campaignName : null,
      activeCampaignStatus: activeTab === 'campaigns' ? activeCampaignContext.campaignStatus : null,
      activeCampaignSubTab: activeTab === 'campaigns' ? activeCampaignContext.subTab : null,
      activeStepOrder: activeTab === 'campaigns' ? activeCampaignContext.stepOrder : null,
      activeThreadKey: activeTab === 'unibox' ? activeThreadKey : null,
      activeSettingsSection: activeTab === 'settings' ? settingsSection : null,
      activeCampaignSummary:
        activeTab === 'campaigns' ? activeCampaignContext.campaignSummary || null : null,
    });
  }, [
    setPageContext,
    activeTab,
    activeCampaignId,
    activeCampaignContext,
    activeThreadKey,
    settingsSection,
  ]);

  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userAvatarUrl, setUserAvatarUrl] = useState<string | null>(null);
  const [userFullName, setUserFullName] = useState<string>('');
  const [workspaceId, setWorkspaceId] = useState<string>('');
  const [workspaceName, setWorkspaceName] = useState<string>('My Workspace');
  const [workspaceRole, setWorkspaceRole] = useState<WorkspaceRole | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [deepLinkWorkspaceState, setDeepLinkWorkspaceState] = useState<'ready' | 'switching' | 'no_access'>('ready');
  const [deepLinkBlockedWorkspaceId, setDeepLinkBlockedWorkspaceId] = useState<string>('');
  const [inboxesCount, setInboxesCount] = useState<number>(0);

  const [isLoadingAccounts, setIsLoadingAccounts] = useState(true);
  const [isRefreshingLogs, setIsRefreshingLogs] = useState(false);

  const [notification, setNotification] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Check URL query parameters + browser Back/Forward (popstate) history sync
  useEffect(() => {
    const syncFromUrl = () => {
      const tabParam = getUrlParam('tab') || searchParams.get('tab');
      const secParam = getUrlParam('section') || searchParams.get('section');

      if (tabParam && SETTINGS_TAB_MAP[tabParam]) {
        setSettingsSection(SETTINGS_TAB_MAP[tabParam]);
        setActiveTab('settings');
      } else if (tabParam && CORE_TABS.includes(tabParam as TabView)) {
        setActiveTab(tabParam as TabView);
        if (
          tabParam === 'settings' &&
          secParam &&
          VALID_SETTINGS_SECTIONS.includes(secParam as SettingsSection)
        ) {
          setSettingsSection(secParam as SettingsSection);
        }
      } else if (!tabParam) {
        setActiveTab('fleet');
      }
    };

    syncFromUrl();

    const authStatus = searchParams.get('auth_status');
    const email = searchParams.get('email');
    const errorMsg = searchParams.get('message');

    if (authStatus === 'success' && email) {
      setNotification({
        type: 'success',
        message: `Successfully connected mailbox: ${email}`,
      });
      navigateToTab('fleet');
    } else if (authStatus === 'error') {
      setNotification({
        type: 'error',
        message: `Authentication error: ${errorMsg || 'Failed to authenticate account'}`,
      });
      setUrlParams({ auth_status: null, email: null, message: null });
    }

    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, [searchParams]);

  // Load user & workspace profile metadata (including custom avatar)
  const loadProfileMeta = useCallback(async () => {
    try {
      // The signed-in name and photo show straight away; the saved profile below replaces them,
      // so they are only used until it has arrived. The auth library loads on its own, after the page.
      let profileApplied = false;
      void import('@/lib/email/supabase/client')
        .then(({ createClient }) => createClient().auth.getClaims())
        .then(({ data: claimsData }) => {
          const claims = claimsData?.claims as Record<string, any> | undefined;
          if (!claims?.sub || profileApplied) return;
          if (typeof claims.email === 'string') {
            setUserEmail(claims.email);
          }
          const userMeta = claims.user_metadata as Record<string, any> | undefined;
          if (typeof userMeta?.avatar_url === 'string') {
            setUserAvatarUrl(userMeta.avatar_url);
          }
          if (typeof userMeta?.full_name === 'string') {
            setUserFullName(userMeta.full_name);
          }
        })
        .catch((err) => console.error('Failed to load Supabase auth session:', err));

      const [ctxData, profData] = await Promise.all([
        cachedFetchJson('/api/email/workspace/context', { ttlMs: 30_000 }).catch(() => null),
        cachedFetchJson('/api/email/profile', { ttlMs: 30_000 }).catch(() => null),
        cachedFetchJson('/api/email/billing/entitlements', { ttlMs: 30_000 }).catch(() => null),
      ]);
      if (ctxData?.success && ctxData.workspace) {
        const activeId = ctxData.workspace.id || '';
        const memberWorkspaces = Array.isArray(ctxData.workspaces) ? ctxData.workspaces : [];
        setWorkspaceId(activeId);
        if (ctxData.workspace.name) setWorkspaceName(ctxData.workspace.name);
        if (ctxData.workspace_role) setWorkspaceRole(ctxData.workspace_role);
        if (Array.isArray(ctxData.workspaces)) setWorkspaces(memberWorkspaces);

        const requestedWs =
          (typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('workspace')
            : null) || searchParams.get('workspace');
        const wsDecision = resolveDeepLinkWorkspaceDecision({
          requestedWorkspaceId: requestedWs,
          activeWorkspaceId: activeId,
          memberWorkspaces,
        });
        if (wsDecision.action === 'switch') {
          setDeepLinkWorkspaceState('switching');
          try {
            const switchRes = await fetch('/api/email/workspace/context', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ workspace_id: wsDecision.targetWorkspaceId }),
            });
            if (switchRes.ok) {
              window.location.reload();
              return;
            }
          } catch {
            // fall through to no_access if switch fails
          }
          setDeepLinkBlockedWorkspaceId(wsDecision.targetWorkspaceId);
          setDeepLinkWorkspaceState('no_access');
        } else if (wsDecision.action === 'no_access') {
          setDeepLinkBlockedWorkspaceId(wsDecision.requestedWorkspaceId);
          setDeepLinkWorkspaceState('no_access');
        } else {
          setDeepLinkWorkspaceState('ready');
          setDeepLinkBlockedWorkspaceId('');
        }

        if (ctxData.revoked_fallback) {
          setNotification({
            type: 'error',
            message: 'Access to the previous workspace changed; switched to your active workspace.',
          });
        }
      }
      if (profData?.success && profData.profile) {
        profileApplied = true;
        if (profData.profile.email) setUserEmail(profData.profile.email);
        setUserAvatarUrl(profData.profile.avatar_url || null);
        setUserFullName(profData.profile.full_name || '');
        if (!ctxData?.success && profData.workspace_role) {
          setWorkspaceRole(profData.workspace_role);
        }
      }
    } catch (err) {
      console.error('Failed to load Supabase auth session:', err);
    }
  }, []);

  const handleSwitchWorkspace = async (nextWorkspaceId: string) => {
    if (!nextWorkspaceId || nextWorkspaceId === workspaceId) return;
    try {
      const res = await fetch('/api/email/workspace/context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace_id: nextWorkspaceId }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        window.location.reload();
      } else {
        setNotification({ type: 'error', message: data.error || 'Could not switch workspace' });
      }
    } catch {
      setNotification({ type: 'error', message: 'Failed to switch workspace' });
    }
  };

  useEffect(() => {
    loadProfileMeta();
    const onProfileUpdated = () => loadProfileMeta();
    window.addEventListener('scalepods:profile-updated', onProfileUpdated);
    return () => window.removeEventListener('scalepods:profile-updated', onProfileUpdated);
  }, [loadProfileMeta]);

  // Load accounts from Supabase
  const fetchAccounts = useCallback(async () => {
    try {
      setIsLoadingAccounts(true);
      const res = await fetch('/api/email/email-accounts');
      const data = await res.json();
      if (data.success) {
        if (data.workspace?.name) {
          setWorkspaceName(data.workspace.name);
        }
        setInboxesCount(data.count ?? data.accounts?.length ?? 0);
        if (Array.isArray(data.accounts)) {
          setAccounts(
            data.accounts.map((a: any) => ({
              id: a.id,
              email: a.email,
              name: a.display_name || a.email,
              picture: null,
              status: a.status,
              auth_type:
                a.provider === 'google_oauth'
                  ? 'oauth'
                  : a.provider === 'microsoft_oauth'
                  ? 'microsoft_oauth'
                  : 'app_password',
              created_at: new Date(a.created_at).getTime(),
              updated_at: new Date(a.updated_at).getTime(),
              last_used_at: a.last_sent_at ? new Date(a.last_sent_at).getTime() : null,
              daily_send_limit: a.daily_send_limit || 30,
              emails_sent_today: a.emails_sent_today || 0,
              last_sent_at: a.last_sent_at ? new Date(a.last_sent_at).getTime() : null,
              quota_reset_at: a.quota_reset_at ? new Date(a.quota_reset_at).getTime() : Date.now(),
              is_active_for_sending: Boolean(a.is_active),
            }))
          );
        }
      }
    } catch (err) {
      console.error('Failed to load accounts:', err);
    } finally {
      setIsLoadingAccounts(false);
    }
  }, []);

  const { query: dateQuery } = useDateRange();
  // Load logs only for Owner / Admin (prevents Member 403 noise on mount)
  const fetchLogs = useCallback(async () => {
    if (workspaceRole !== 'owner' && workspaceRole !== 'admin') {
      setLogs([]);
      setAuditLogs([]);
      return;
    }
    try {
      setIsRefreshingLogs(true);
      const res = await fetch(`/api/email/logs?${dateQuery}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.logs)) {
        setLogs(data.logs);
        setAuditLogs(Array.isArray(data.auditLogs) ? data.auditLogs : []);
        setAuditTableReady(data.auditTableReady !== false);
      }
    } catch (err) {
      console.error('Failed to load logs:', err);
    } finally {
      setIsRefreshingLogs(false);
    }
  }, [workspaceRole, dateQuery]);

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  useEffect(() => {
    if (workspaceRole === 'owner' || workspaceRole === 'admin') {
      fetchLogs();
    }
  }, [workspaceRole, fetchLogs]);

  const fetchCreditsAndJobs = useCallback(async () => {
    try {
      const [credRes, jobsRes] = await Promise.all([
        fetch('/api/email/credits'),
        fetch('/api/email/verification/jobs'),
      ]);
      const [credData, jobsData] = await Promise.all([credRes.json(), jobsRes.json()]);
      if (credData.success && credData.wallet) {
        setCreditBalance(credData.wallet.balance);
      }
      if (jobsData.success && Array.isArray(jobsData.jobs)) {
        setVerificationJobs(jobsData.jobs);
      }
    } catch {
      // Ignore transient poll failures
    }
  }, []);

  useEffect(() => {
    fetchCreditsAndJobs();
    const onMutated = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      fetchCreditsAndJobs();
      if (!detail.scope || detail.scope === 'email_accounts' || detail.scope === 'all') {
        fetchAccounts();
      }
    };
    window.addEventListener('scalepods:data-mutated', onMutated);
    return () => window.removeEventListener('scalepods:data-mutated', onMutated);
  }, [fetchCreditsAndJobs, fetchAccounts]);

  useEffect(() => {
    const hasRunning = verificationJobs.some(
      (j) => j.status === 'queued' || j.status === 'processing'
    );
    if (!hasRunning) return;
    const timer = setInterval(fetchCreditsAndJobs, 4000);
    return () => clearInterval(timer);
  }, [verificationJobs, fetchCreditsAndJobs]);

  // Listen for in-app navigation requests from ScalePods AI Drawer links
  useEffect(() => {
    const coreTabs: TabView[] = [
      'fleet',
      'campaigns',
      'leads',
      'unibox',
      'reports',
      'agents',
      'ai-settings',
      'settings',
    ];
    const onNavigate = (e: Event) => {
      const targetTab = (e as CustomEvent)?.detail?.tab;
      if (!targetTab) return;
      if (targetTab === 'security') {
        setIsSecurityModalOpen(true);
        return;
      }
      if (SETTINGS_TAB_MAP[targetTab]) {
        navigateToTab('settings', SETTINGS_TAB_MAP[targetTab]);
        return;
      }
      if (CORE_TABS.includes(targetTab as TabView)) {
        navigateToTab(targetTab as TabView);
      }
    };
    window.addEventListener('scalepods:navigate', onNavigate);
    registerEmailTabNavigator((targetTab: string) => {
      if (targetTab === 'security') {
        setIsSecurityModalOpen(true);
        return;
      }
      if (SETTINGS_TAB_MAP[targetTab]) {
        navigateToTab('settings', SETTINGS_TAB_MAP[targetTab]);
        return;
      }
      if (CORE_TABS.includes(targetTab as TabView)) {
        navigateToTab(targetTab as TabView);
      }
    });
    return () => {
      window.removeEventListener('scalepods:navigate', onNavigate);
      registerEmailTabNavigator(null);
    };
  }, [registerEmailTabNavigator]);

  const handleSignOut = async () => {
    try {
      await Promise.all([
        import('@/lib/email/supabase/client')
          .then(({ createClient }) => createClient().auth.signOut())
          .catch(() => {}),
        fetch('/api/email/auth/logout', { method: 'POST' }).catch(() => {}),
        appLogout().catch(() => {}),
      ]);
      window.location.href = '/';
    } catch (err) {
      console.error('Sign out error:', err);
      window.location.href = '/';
    }
  };

  const prefetchedTabsRef = React.useRef<Set<TabView>>(new Set());
  const prefetchTab = useCallback((tab: TabView) => {
    if (prefetchedTabsRef.current.has(tab)) return;
    prefetchedTabsRef.current.add(tab);
    switch (tab) {
      case 'fleet':
        void import('@/components/email/SupabaseEmailAccountsView');
        break;
      case 'campaigns':
        void import('@/components/email/SupabaseCampaignsView');
        break;
      case 'leads':
        void import('@/components/email/SupabaseLeadsCrmView');
        break;
      case 'unibox':
        void import('@/components/email/SupabaseUniboxView');
        break;
      case 'crm':
        void import('@/components/email/SupabaseCrmView');
        break;
      case 'reports':
        void import('@/components/email/SupabaseReportsView');
        break;
      case 'agents':
        void import('@/components/email/SupabaseAgentsView');
        break;
      case 'ai-settings':
        void import('@/components/email/SupabaseAiSettingsView');
        break;
      case 'settings':
        void import('@/components/email/SupabaseSettingsHub');
        break;
    }
  }, []);

  const navItems = [
    { id: 'fleet' as TabView, label: 'Email Accounts', icon: Mail, badge: inboxesCount > 0 ? inboxesCount : null },
    { id: 'campaigns' as TabView, label: 'Campaigns', icon: Send, badge: null },
    { id: 'leads' as TabView, label: 'Leads', icon: Users, badge: null },
    { id: 'unibox' as TabView, label: 'Unibox', icon: Inbox, badge: null },
    { id: 'crm' as TabView, label: 'Sales CRM', icon: Briefcase, badge: null },
    { id: 'reports' as TabView, label: 'Reports', icon: BarChart3, badge: null },
    { id: 'agents' as TabView, label: 'AI Agents', icon: Bot, badge: null },
    { id: 'ai-settings' as TabView, label: 'AI Copilot', icon: Brain, badge: null },
  ];

  const getSectionTitle = () => {
    switch (activeTab) {
      case 'fleet':
        return 'Email Accounts';
      case 'campaigns':
        return 'Campaigns';
      case 'leads':
        return 'Leads';
      case 'unibox':
        return 'Unibox';
      case 'crm':
        return 'Sales CRM';
      case 'reports':
        return 'Reports';
      case 'agents':
        return 'AI agents';
      case 'ai-settings':
        return 'AI Copilot & Settings';
      case 'settings':
        return 'Settings & Workspace';
      default:
        return 'ScalePods Outreach';
    }
  };

  // These sections print their own title, so the top bar doesn't repeat it.
  const hasOwnTitle = ['fleet', 'campaigns', 'unibox', 'ai-settings', 'settings'].includes(activeTab);

  const headerContent = (
    <>
      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
        <button
          type="button"
          onClick={() => setMobileNavOpen(true)}
          className="hidden p-1.5 rounded-lg bg-surface border border-line text-fg-2 hover:text-fg"
          aria-label="Open navigation menu"
        >
          <Menu className="w-4 h-4" />
        </button>
        {!hasOwnTitle && (
          <>
            <h1 className="text-sm font-semibold text-fg tracking-tight truncate max-w-[220px] sm:max-w-none">
              {getSectionTitle()}
            </h1>
            <div className="hidden md:block h-4 w-px bg-surface-3" />
          </>
        )}
        {workspaces.length > 1 ? (
          <div className="hidden md:flex items-center gap-1.5 max-w-[230px]">
            <Select
              value={workspaceId}
              onValueChange={handleSwitchWorkspace}
              triggerClassName="h-8 px-2.5 py-1 rounded-md bg-surface border-line text-xs text-fg"
              options={workspaces.map((w) => ({
                value: w.id,
                label: `${w.name} (${w.role})`,
              }))}
            />
          </div>
        ) : (
          <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface border border-line text-xs text-fg-3 max-w-[190px]">
            <Building2 className="w-3.5 h-3.5 text-brand shrink-0" />
            <span className="font-medium text-fg truncate">{workspaceName}</span>
          </div>
        )}
        {/* Only members need telling: some settings are closed to them. */}
        {workspaceRole === 'member' && activeTab !== 'fleet' && activeTab !== 'settings' && (
          <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface border border-line text-[11px] text-fg-2 shrink-0">
            Member
            <InfoTooltip content="Only the workspace owner or an admin can change workspace settings" />
          </span>
        )}
      </div>

      {/* Right Header Quick Controls */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <EmailSetupGuideHeaderPill />
        {process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL === 'true' && (
          <Link
            href="/dashboard/leads/discover"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-brand/15 border border-transparent hover:border-brand text-xs font-medium text-brand transition-colors shrink-0"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Discover Leads</span>
          </Link>
        )}
        <button
          type="button"
          onClick={() => window.location.assign('/dashboard/settings#profile')}
          className={`hidden sm:flex items-center gap-2 px-2 sm:px-2.5 py-1 rounded-lg border text-xs transition-colors ${
            activeTab === 'settings'
              ? 'bg-brand/15 border-transparent text-brand'
              : 'bg-surface border-line hover:border-tint/[0.16] text-fg-3 hover:text-fg'
          }`}
          aria-label="Open Account Profile & Settings"
          title="Open Settings & Workspace Preferences"
        >
          {userAvatarUrl ? (
            <img
              src={userAvatarUrl}
              alt={userFullName || userEmail || 'Profile'}
              className="w-4 h-4 rounded-full object-cover border border-tint/[0.14] shrink-0"
            />
          ) : (
            <div className="w-4 h-4 rounded-full bg-surface-2 border border-tint/[0.12] flex items-center justify-center text-[9px] font-semibold text-fg shrink-0">
              {(userFullName || userEmail || 'U')[0].toUpperCase()}
            </div>
          )}
          <span className="hidden xl:inline text-fg-2 max-w-[180px] truncate">
            {userFullName || userEmail || 'Account'}
          </span>
        </button>
      </div>
    </>
  );

  return (
    <EmailGuideProvider onNavigateTab={navigateToTab}>
      <div className={`email-app ${inter.variable} ${jetbrainsMono.variable} bg-canvas text-fg flex rounded-2xl border border-tint/[0.06] overflow-clip ${activeTab === 'unibox' ? 'lg:rounded-none lg:border-0' : ''}`}>
      {/* Navigation lives in the dashboard sidebar (Email group); see app/dashboard/layout.tsx */}
      {/* ======================================================== */}
      {/* 2. MAIN APP CONTENT CONTAINER                            */}
      {/* ======================================================== */}
      <div
        className={`flex-1 flex flex-col min-w-0 bg-canvas ${
          // Unibox fills the screen and scrolls inside its own panes; other sections grow with their content
          activeTab === 'unibox' ? 'h-[calc(100dvh-90px)] lg:h-[calc(100dvh-56px)] min-h-[520px]' : 'min-h-[calc(100vh-7rem)]'
        }`}
      >
        {/* Minimal Header. On the Unibox it moves into the app's top bar, so the mail gets its height. */}
        {headerSlot ? (
          createPortal(headerContent, headerSlot)
        ) : (
          <header className={`${activeTab === 'unibox' ? 'h-12' : 'h-14'} border-b border-line bg-canvas px-4 sm:px-6 flex items-center justify-between shrink-0 relative z-30`}>
            {headerContent}
          </header>
        )}

        {/* Expired Session Recovery Banner (z-[70] floats above open z-50 modals so Sign In Again stays clickable without discarding drafts) */}
        {sessionExpired && (
          <div className="fixed top-3 inset-x-0 z-[70] px-4 sm:px-6 pointer-events-none">
            <div
              role="alert"
              data-testid="session-expired-banner"
              className="pointer-events-auto max-w-4xl mx-auto p-3 rounded-xl border bg-surface border-warning/50 text-warning shadow-2xl flex flex-wrap items-center justify-between gap-3 text-xs font-medium"
            >
              <div className="flex items-center gap-2.5">
                <AlertCircle className="h-4 w-4 text-warning shrink-0" />
                <span>
                  Your session expired. Your unsaved form drafts are safely preserved — sign in again to continue.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const current = `${window.location.pathname}${window.location.search}`;
                    window.location.href = `/dashboard/email?expired=1&returnTo=${encodeURIComponent(current)}`;
                  }}
                  className="px-3 py-1.5 rounded-md bg-brand-solid hover:bg-brand-solid-hover text-white font-semibold transition-colors"
                >
                  Sign In Again
                </button>
                <button
                  type="button"
                  onClick={() => setSessionExpired(false)}
                  className="p-1 rounded text-warning/70 hover:text-fg transition-colors"
                  aria-label="Dismiss session warning"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Floating Toast Notification */}
        {notification && (
          <div className="px-6 pt-4">
            <div
              role="status"
              aria-live="polite"
              className={`p-3 rounded-lg border flex items-center justify-between gap-3 text-xs font-medium transition-all ${
                notification.type === 'success'
                  ? 'bg-success/10 border-transparent text-success'
                  : 'bg-danger/10 border-transparent text-danger'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {notification.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 text-success shrink-0" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-danger shrink-0" />
                )}
                <span>{notification.message}</span>
              </div>
              <button
                onClick={() => setNotification(null)}
                className="p-1 rounded text-fg-3 hover:text-fg transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* View Content Renderer with Tab Error Boundary & Smooth Page Transition */}
        <main className={`flex-1 min-w-0 overflow-x-clip ${activeTab === 'unibox' ? 'min-h-0 p-2 sm:p-3 lg:p-0' : 'p-4 sm:p-6 pb-24'}`}>
          {deepLinkWorkspaceState === 'switching' ? (
            <div className="max-w-lg mx-auto my-12 rounded-xl border border-tint/[0.08] bg-surface p-6 text-center space-y-3">
              <Loader2 className="h-6 w-6 animate-spin text-primary mx-auto" />
              <p className="text-sm font-medium text-fg">Switching to workspace...</p>
              <p className="text-xs text-fg-3">Aligning your active workspace before opening this conversation.</p>
            </div>
          ) : deepLinkWorkspaceState === 'no_access' ? (
            <div className="max-w-lg mx-auto my-12 rounded-xl border border-tint/[0.08] bg-surface p-6 text-center space-y-3">
              <Shield className="h-6 w-6 text-danger mx-auto" />
              <p className="text-sm font-semibold text-fg">No access to workspace</p>
              <p className="text-xs text-fg-3">
                You do not have permission to open workspace{' '}
                <span className="font-mono text-fg-2">{deepLinkBlockedWorkspaceId || 'requested'}</span>.
              </p>
              <button
                type="button"
                onClick={() => {
                  setUrlParams({ workspace: null, thread: null, message: null });
                  setDeepLinkWorkspaceState('ready');
                  setDeepLinkBlockedWorkspaceId('');
                }}
                className="mt-2 inline-flex items-center justify-center rounded-lg border border-tint/[0.08] bg-tint/[0.06] px-3.5 py-2 text-xs font-medium text-fg hover:bg-tint/[0.1] transition-colors"
              >
                Return to active workspace
              </button>
            </div>
          ) : (
          <div key={activeTab} className={`animate-page-enter min-w-0 ${activeTab === 'unibox' ? 'h-full' : ''}`}>
            <TabErrorBoundary tabName={activeTab}>
              {activeTab === 'fleet' && (
                <SupabaseEmailAccountsView
                  onAccountListChanged={fetchAccounts}
                  workspaceRole={workspaceRole || 'member'}
                />
              )}

              {activeTab === 'campaigns' && (
                <SupabaseCampaignsView
                  onRefreshStats={fetchAccounts}
                  onActiveCampaignChange={setActiveCampaignId}
                  onActiveCampaignContextChange={setActiveCampaignContext}
                  workspaceRole={workspaceRole || 'owner'}
                />
              )}

              {activeTab === 'unibox' && (
                <SupabaseUniboxView onActiveThreadChange={setActiveThreadKey} />
              )}

              {activeTab === 'crm' && (
                <div className="max-w-7xl mx-auto">
                  <SupabaseCrmView />
                </div>
              )}

              {activeTab === 'agents' && (
                <div className="max-w-7xl mx-auto">
                  <SupabaseAgentsView />
                </div>
              )}

              {activeTab === 'ai-settings' && (
                <div className="max-w-7xl mx-auto">
                  <SupabaseAiSettingsView />
                </div>
              )}

              {activeTab === 'leads' && (
                <div className="max-w-7xl mx-auto">
                  <SupabaseLeadsCrmView />
                </div>
              )}

              {activeTab === 'reports' && (
                <div className="max-w-7xl mx-auto">
                  <SupabaseReportsView
                    onOpenCampaign={() => {
                      navigateToTab('campaigns');
                    }}
                  />
                </div>
              )}

              {activeTab === 'settings' && (
                <div className="w-full max-w-[1440px] mx-auto">
                  <SupabaseSettingsHub
                    initialSection={settingsSection}
                    accounts={accounts}
                    logs={logs}
                    auditLogs={auditLogs}
                    auditTableReady={auditTableReady}
                    onRefreshLogs={fetchLogs}
                    isRefreshingLogs={isRefreshingLogs}
                    onOpenSecurityModal={() => setIsSecurityModalOpen(true)}
                    onWorkspaceRenamed={(name) => setWorkspaceName(name)}
                    onSignOut={handleSignOut}
                    workspaceRole={workspaceRole || 'member'}
                  />
                </div>
              )}
            </TabErrorBoundary>
          </div>
          )}
        </main>
      </div>

      <AccountSecurityModal
        isOpen={isSecurityModalOpen}
        onClose={() => setIsSecurityModalOpen(false)}
        userEmail={userEmail}
        workspaceName={workspaceName}
        workspaceRole={workspaceRole || 'member'}
      />

      {/* Persistent Background Email Verification Banner */}
      {(() => {
        const runningJob = verificationJobs.find(
          (j) => j.status === 'queued' || j.status === 'processing'
        );
        const readyJob = verificationJobs.find((j) => j.status === 'completed');

        if (runningJob) {
          const pct =
            runningJob.total_emails > 0
              ? Math.round((runningJob.processed_emails / runningJob.total_emails) * 100)
              : 0;
          return (
            <div
              role="status"
              aria-live="polite"
              className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-xl bg-surface border border-brand/40 shadow-2xl flex items-center gap-2.5 text-xs text-fg tabular-nums"
            >
              <ScalePodsVerificationSweep active size={22} className="shrink-0" />
              <span>
                Verifying {runningJob.total_emails} leads... {pct}%
              </span>
            </div>
          );
        }

        if (readyJob) {
          return (
            <button
              type="button"
              onClick={() => setReviewJob(readyJob)}
              className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-xl bg-success/10 hover:bg-success/10 border border-transparent shadow-2xl flex items-center gap-2 text-xs font-medium text-success transition-colors cursor-pointer"
            >
              <ScalePodsVerificationSweep
                size={20}
                results={['valid', 'valid', 'valid', 'valid', 'valid', 'valid', 'valid', 'valid']}
                className="shrink-0"
              />
              <span>Verification Complete — Review Results</span>
            </button>
          );
        }

        return null;
      })()}

      <VerificationResultsModal
        job={reviewJob}
        open={Boolean(reviewJob)}
        onOpenChange={(open) => {
          if (!open) setReviewJob(null);
        }}
        onResolved={() => {
          setReviewJob(null);
          fetchCreditsAndJobs();
        }}
      />
      </div>
      <EmailSetupGuide />
    </EmailGuideProvider>
  );
}

export default function EmailApp() {
  return (
    <Suspense
      fallback={
        <div className="email-app bg-canvas p-6 rounded-2xl">
          <DynamicSkeleton />
        </div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}
