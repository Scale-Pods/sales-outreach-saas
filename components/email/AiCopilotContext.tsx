'use client';

import React, {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';
import { DraggableAiLauncher } from '@/components/email/DraggableAiLauncher';
import type { PageContext } from '@/lib/email/ai-ops-agent';

const ScalePodsAiDrawer = dynamic(
  () => import('@/components/email/ScalePodsAiDrawer').then((m) => m.ScalePodsAiDrawer),
  { ssr: false }
);

const SupportTicketDrawer = dynamic(
  () => import('@/components/email/SupportTicketDrawer').then((m) => m.SupportTicketDrawer),
  { ssr: false }
);

export type CopilotChannel =
  | 'email'
  | 'voice'
  | 'whatsapp'
  | 'leads'
  | 'billing'
  | 'credentials'
  | 'settings'
  | 'dashboard';

export interface AiCopilotContextValue {
  isOpen: boolean;
  setIsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  openCopilot: () => void;
  closeCopilot: () => void;
  toggleCopilot: () => void;
  isStreaming: boolean;
  setIsStreaming: React.Dispatch<React.SetStateAction<boolean>>;
  isSupportOpen: boolean;
  setIsSupportOpen: React.Dispatch<React.SetStateAction<boolean>>;
  pageContext: PageContext;
  setPageContext: (ctx: Partial<PageContext>) => void;
  resetChannelContext: () => void;
}

const AiCopilotContext = createContext<AiCopilotContextValue | null>(null);

function deriveChannel(pathname: string): CopilotChannel {
  if (pathname.startsWith('/dashboard/email')) return 'email';
  if (pathname.startsWith('/dashboard/voice')) return 'voice';
  if (pathname.startsWith('/dashboard/whatsapp')) return 'whatsapp';
  if (pathname.startsWith('/dashboard/leads')) return 'leads';
  if (pathname.startsWith('/dashboard/billing')) return 'billing';
  if (pathname.startsWith('/dashboard/credentials')) return 'credentials';
  if (pathname.startsWith('/dashboard/settings')) return 'settings';
  return 'dashboard';
}

export interface UrlSyncSnapshot {
  urlTab: string | null;
  urlCampId: string | null;
  urlAgentId: string | null;
  urlThread: string | null;
}

function UrlParamsObserver({ onChange }: { onChange: (snap: UrlSyncSnapshot) => void }) {
  const searchParams = useSearchParams();
  const urlTab = searchParams.get('tab');
  const urlCampId = searchParams.get('campaignId');
  const urlAgentId = searchParams.get('agentId');
  const urlThread = searchParams.get('thread');

  useEffect(() => {
    onChange({ urlTab, urlCampId, urlAgentId, urlThread });
  }, [urlTab, urlCampId, urlAgentId, urlThread, onChange]);

  return null;
}

export function AiCopilotProvider({ children }: { children: React.ReactNode }) {
  const parentCopilot = useContext(AiCopilotContext);
  if (parentCopilot) {
    return <>{children}</>;
  }

  return <AiCopilotProviderInner>{children}</AiCopilotProviderInner>;
}

function AiCopilotProviderInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/dashboard';
  const [urlSnap, setUrlSnap] = useState<UrlSyncSnapshot>({
    urlTab: null,
    urlCampId: null,
    urlAgentId: null,
    urlThread: null,
  });

  const [isOpen, setIsOpen] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const [overrideContext, setOverrideContext] = useState<Partial<PageContext>>({});

  const setPageContext = useCallback((ctx: Partial<PageContext>) => {
    setOverrideContext((prev) => ({ ...prev, ...ctx }));
  }, []);

  const resetChannelContext = useCallback(() => {
    setOverrideContext({});
  }, []);

  // Reset channel-specific overrides cleanly whenever route changes across dashboard modules
  useEffect(() => {
    setOverrideContext({});
  }, [pathname]);

  // Global Cmd+K / Ctrl+K shortcut to toggle ScalePods AI Copilot anywhere inside /dashboard/*
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Global support ticket drawer listener (used by Raise Support Ticket inside Copilot & tabs)
  useEffect(() => {
    const onOpenSupport = () => setIsSupportOpen(true);
    const onOpenCopilot = () => setIsOpen(true);
    window.addEventListener('scalepods:open-support', onOpenSupport);
    window.addEventListener('scalepods:open-copilot', onOpenCopilot);
    return () => {
      window.removeEventListener('scalepods:open-support', onOpenSupport);
      window.removeEventListener('scalepods:open-copilot', onOpenCopilot);
    };
  }, []);

  const derivedChannel = deriveChannel(pathname);
  const { urlTab, urlCampId, urlAgentId, urlThread } = urlSnap;

  const mergedPageContext: PageContext = useMemo(() => {
    const baseView =
      derivedChannel === 'email'
        ? urlTab || 'fleet'
        : pathname.replace(/^\/dashboard\/?/, '') || 'overview';
    return {
      channel: derivedChannel,
      pathname,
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
    derivedChannel,
    pathname,
    urlTab,
    urlCampId,
    urlAgentId,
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
      pageContext: mergedPageContext,
      setPageContext,
      resetChannelContext,
    }),
    [isOpen, isStreaming, isSupportOpen, mergedPageContext, setPageContext, resetChannelContext]
  );

  // Exclude /dashboard/admin from floating SaaS Copilot overlays so ops console stays clean
  const hideOnAdmin = pathname.startsWith('/dashboard/admin');

  return (
    <AiCopilotContext.Provider value={value}>
      <Suspense fallback={null}>
        <UrlParamsObserver onChange={setUrlSnap} />
      </Suspense>
      {children}
      {!hideOnAdmin && (
        <>
          <DraggableAiLauncher
            isOpen={isOpen}
            isStreaming={isStreaming}
            onToggle={() => setIsOpen((prev) => !prev)}
          />
          <ScalePodsAiDrawer
            isOpen={isOpen}
            onClose={() => setIsOpen(false)}
            onStreamingChange={setIsStreaming}
            pageContext={mergedPageContext}
          />
          <SupportTicketDrawer
            isOpen={isSupportOpen}
            onClose={() => setIsSupportOpen(false)}
            autoContext={{
              channel: mergedPageContext.channel,
              pathname: mergedPageContext.pathname,
              currentView: mergedPageContext.currentView,
              activeCampaignId: mergedPageContext.activeCampaignId,
              activeCampaignName: mergedPageContext.activeCampaignName,
              activeCampaignStatus: mergedPageContext.activeCampaignStatus,
              activeThreadKey: mergedPageContext.activeThreadKey,
              activeSettingsSection: mergedPageContext.activeSettingsSection,
            }}
          />
        </>
      )}
    </AiCopilotContext.Provider>
  );
}

export function useOptionalAiCopilot(): AiCopilotContextValue | null {
  return useContext(AiCopilotContext);
}

export function useAiCopilot(): AiCopilotContextValue {
  const ctx = useContext(AiCopilotContext);
  if (!ctx) {
    throw new Error('useAiCopilot must be used inside AiCopilotProvider');
  }
  return ctx;
}
