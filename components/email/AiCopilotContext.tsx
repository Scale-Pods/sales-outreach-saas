'use client';

import React, {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { ActiveCopilotDomain, PageContext } from '@/lib/email/ai-ops-agent';
import type { SupportPrefill } from '@/components/support/open-help';

export type CopilotChannel =
  | 'email'
  | 'leads'
  | 'billing'
  | 'voice'
  | 'credentials'
  | 'settings'
  | 'dashboard';

export interface UrlSyncSnapshot {
  urlTab: string | null;
  urlCampId: string | null;
  urlAgentId: string | null;
  urlThread: string | null;
  aiSession: string | null;
  aiMsg: string | null;
}

export interface AiCopilotContextValue {
  isOpen: boolean;
  setIsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  openCopilot: () => void;
  closeCopilot: () => void;
  toggleCopilot: () => void;
  isStreaming: boolean;
  setIsStreaming: React.Dispatch<React.SetStateAction<boolean>>;
  isSupportOpen: boolean;
  supportPrefill: (SupportPrefill & { at: number }) | null;
  setIsSupportOpen: React.Dispatch<React.SetStateAction<boolean>>;
  currentPath: string;
  activeDomain: ActiveCopilotDomain;
  deepLinkSessionId: string | null;
  deepLinkMessageId: string | null;
  pageContext: PageContext;
  setPageContext: (ctx: Partial<PageContext>) => void;
  resetChannelContext: () => void;
  registerEmailTabNavigator: (handler: ((tab: string) => void) | null) => void;
  navigateInApp: (route: string) => void;
}

const AiCopilotContext = createContext<AiCopilotContextValue | null>(null);

export function deriveActiveDomain(pathname: string): ActiveCopilotDomain {
  if (pathname.startsWith('/dashboard/email')) return 'email';
  if (pathname.startsWith('/dashboard/leads/discover')) return 'lead_discovery';
  if (pathname.startsWith('/dashboard/leads')) return 'leads';
  if (pathname.startsWith('/dashboard/voice')) return 'voice';
  if (pathname.startsWith('/dashboard/credentials')) return 'credentials';
  if (pathname.startsWith('/dashboard/billing')) return 'billing';
  if (pathname.startsWith('/dashboard/settings')) return 'settings';
  return 'overview';
}

function deriveChannel(domain: ActiveCopilotDomain): CopilotChannel {
  if (domain === 'email') return 'email';
  if (domain === 'leads' || domain === 'lead_discovery') return 'leads';
  if (domain === 'voice') return 'voice';
  if (domain === 'credentials') return 'credentials';
  if (domain === 'billing') return 'billing';
  if (domain === 'settings') return 'settings';
  return 'dashboard';
}

function isHiddenAdminRoute(pathname: string): boolean {
  return pathname === '/dashboard/admin' ||
    pathname.startsWith('/dashboard/admin/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/');
}

function UrlParamsObserver({ onChange }: { onChange: (snap: UrlSyncSnapshot) => void }) {
  const searchParams = useSearchParams();
  const urlTab = searchParams.get('tab');
  const urlCampId = searchParams.get('campaignId');
  const urlAgentId = searchParams.get('agentId');
  const urlThread = searchParams.get('thread');
  const aiSession = searchParams.get('aiSession');
  const aiMsg = searchParams.get('aiMsg');

  useEffect(() => {
    onChange({ urlTab, urlCampId, urlAgentId, urlThread, aiSession, aiMsg });
  }, [urlTab, urlCampId, urlAgentId, urlThread, aiSession, aiMsg, onChange]);

  return null;
}

export function AiCopilotProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/dashboard';
  const router = useRouter();
  const [urlSnap, setUrlSnap] = useState<UrlSyncSnapshot>({
    urlTab: null,
    urlCampId: null,
    urlAgentId: null,
    urlThread: null,
    aiSession: null,
    aiMsg: null,
  });

  const [isOpen, setIsOpen] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const [supportPrefill, setSupportPrefill] = useState<(SupportPrefill & { at: number }) | null>(null);
  const [overrideContext, setOverrideContext] = useState<Partial<PageContext>>({});
  const emailTabNavigatorRef = useRef<((tab: string) => void) | null>(null);

  const adminHidden = isHiddenAdminRoute(pathname);
  const activeDomain = useMemo(() => deriveActiveDomain(pathname), [pathname]);
  const derivedChannel = useMemo(() => deriveChannel(activeDomain), [activeDomain]);

  useEffect(() => {
    if (!adminHidden && urlSnap.aiSession) {
      setIsOpen(true);
    }
  }, [adminHidden, urlSnap.aiSession]);

  const setPageContext = useCallback((ctx: Partial<PageContext>) => {
    setOverrideContext((prev) => ({ ...prev, ...ctx }));
  }, []);

  const resetChannelContext = useCallback(() => {
    setOverrideContext({});
  }, []);

  const registerEmailTabNavigator = useCallback(
    (handler: ((tab: string) => void) | null) => {
      emailTabNavigatorRef.current = handler;
    },
    []
  );

  // Clear email-specific context overrides when navigating outside /dashboard/email
  useEffect(() => {
    if (!pathname.startsWith('/dashboard/email')) {
      setOverrideContext({});
      emailTabNavigatorRef.current = null;
    }
  }, [pathname]);

  // Global Cmd+K / Ctrl+K shortcut to toggle ScalePods AI Copilot anywhere inside /dashboard/* (except admin)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (adminHidden) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [adminHidden]);

  // Global support ticket & copilot drawer triggers
  useEffect(() => {
    const onOpenSupport = (e: Event) => {
      if (adminHidden) return;
      const detail = (e as CustomEvent<SupportPrefill | undefined>).detail;
      setSupportPrefill(detail && (detail.subject || detail.message) ? { ...detail, at: Date.now() } : null);
      setIsSupportOpen(true);
    };
    const onOpenCopilot = () => {
      if (!adminHidden) setIsOpen(true);
    };
    window.addEventListener('scalepods:open-support', onOpenSupport);
    window.addEventListener('scalepods:open-copilot', onOpenCopilot);
    return () => {
      window.removeEventListener('scalepods:open-support', onOpenSupport);
      window.removeEventListener('scalepods:open-copilot', onOpenCopilot);
    };
  }, [adminHidden]);

  const navigateInApp = useCallback(
    (rawRoute: string) => {
      const route = String(rawRoute || '').trim();
      if (!route) return;

      if (route.startsWith('/#')) {
        const targetTab = route.slice(2).trim();
        if (pathname.startsWith('/dashboard/email') && emailTabNavigatorRef.current) {
          emailTabNavigatorRef.current(targetTab);
          return;
        }
        router.push(`/dashboard/email?tab=${encodeURIComponent(targetTab)}`);
        return;
      }

      if (route.startsWith('/dashboard/email') && pathname.startsWith('/dashboard/email')) {
        try {
          const u = new URL(route, 'https://scalepods.local');
          const tab = u.searchParams.get('section') || u.searchParams.get('tab') || 'fleet';
          if (emailTabNavigatorRef.current) {
            emailTabNavigatorRef.current(tab);
          }
        } catch {}
      }

      router.push(route);
    },
    [pathname, router]
  );

  const { urlTab, urlCampId, urlThread, aiSession, aiMsg } = urlSnap;

  const mergedPageContext: PageContext = useMemo(() => {
    const baseView =
      activeDomain === 'email'
        ? urlTab || 'fleet'
        : pathname.replace(/^\/dashboard\/?/, '') || 'overview';
    return {
      channel: derivedChannel,
      pathname,
      currentPath: pathname,
      activeDomain,
      currentView: overrideContext.currentView || baseView,
      activeCampaignId: overrideContext.activeCampaignId ?? urlCampId ?? null,
      activeCampaignName: overrideContext.activeCampaignName ?? null,
      activeCampaignStatus: overrideContext.activeCampaignStatus ?? null,
      activeCampaignSubTab: overrideContext.activeCampaignSubTab ?? null,
      activeStepOrder: overrideContext.activeStepOrder ?? null,
      activeThreadKey: overrideContext.activeThreadKey ?? urlThread ?? null,
      activeSettingsSection: overrideContext.activeSettingsSection ?? null,
      activeCampaignSummary: overrideContext.activeCampaignSummary ?? null,
      activeLeadId: overrideContext.activeLeadId ?? null,
    };
  }, [
    activeDomain,
    derivedChannel,
    pathname,
    urlTab,
    urlCampId,
    urlThread,
    overrideContext,
  ]);

  const value = useMemo<AiCopilotContextValue>(
    () => ({
      isOpen,
      setIsOpen,
      openCopilot: () => setIsOpen(true),
      closeCopilot: () => setIsOpen(false),
      toggleCopilot: () => setIsOpen((prev) => !prev),
      isStreaming,
      setIsStreaming,
      isSupportOpen,
      setIsSupportOpen,
      supportPrefill,
      currentPath: pathname,
      activeDomain,
      deepLinkSessionId: aiSession,
      deepLinkMessageId: aiMsg,
      pageContext: mergedPageContext,
      setPageContext,
      resetChannelContext,
      registerEmailTabNavigator,
      navigateInApp,
    }),
    [
      isOpen,
      isStreaming,
      isSupportOpen,
      supportPrefill,
      pathname,
      activeDomain,
      aiSession,
      aiMsg,
      mergedPageContext,
      setPageContext,
      resetChannelContext,
      registerEmailTabNavigator,
      navigateInApp,
    ]
  );

  return (
    <AiCopilotContext.Provider value={value}>
      <Suspense fallback={null}>
        <UrlParamsObserver onChange={setUrlSnap} />
      </Suspense>
      {children}
    </AiCopilotContext.Provider>
  );
}

export function useAiCopilot(): AiCopilotContextValue {
  const ctx = useContext(AiCopilotContext);
  if (!ctx) {
    throw new Error('useAiCopilot must be used inside AiCopilotProvider');
  }
  return ctx;
}
