'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import {
  AiCopilotProvider,
  useAiCopilot,
} from '@/components/email/AiCopilotContext';
import { DraggableAiLauncher } from '@/components/email/DraggableAiLauncher';

const ScalePodsAiDrawer = dynamic(
  () => import('@/components/email/ScalePodsAiDrawer').then((m) => m.ScalePodsAiDrawer),
  { ssr: false }
);

const SupportTicketDrawer = dynamic(
  () => import('@/components/email/SupportTicketDrawer').then((m) => m.SupportTicketDrawer),
  { ssr: false }
);

function GlobalCopilotOverlays() {
  const pathname = usePathname() || '/dashboard';
  const {
    isOpen,
    setIsOpen,
    isStreaming,
    setIsStreaming,
    isSupportOpen,
    setIsSupportOpen,
    supportPrefill,
    pageContext,
    deepLinkSessionId,
    deepLinkMessageId,
  } = useAiCopilot();

  // The panels render on <body>: inside the app shell the setup guide's overlay would paint over them.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // lets the setup guide step aside while a help panel is open
  const helpOpen = isOpen || isSupportOpen;
  useEffect(() => {
    document.body.toggleAttribute('data-help-open', helpOpen);
    window.dispatchEvent(new Event('scalepods:help-toggle'));
    return () => {
      document.body.removeAttribute('data-help-open');
      window.dispatchEvent(new Event('scalepods:help-toggle'));
    };
  }, [helpOpen]);

  // Strictly isolate Platform Admin routes from SaaS Copilot overlays
  if (
    pathname === '/dashboard/admin' ||
    pathname.startsWith('/dashboard/admin/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/')
  ) {
    return null;
  }

  // data-guide-allow: the setup guide greys the page out but never blocks help
  return (
    <div data-guide-allow className="contents">
      <DraggableAiLauncher
        isOpen={isOpen}
        isStreaming={isStreaming}
        onToggle={() => setIsOpen((prev) => !prev)}
      />
      {mounted && createPortal(
      <div data-guide-allow className="contents">
      <ScalePodsAiDrawer
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        onStreamingChange={setIsStreaming}
        pageContext={pageContext}
        deepLinkSessionId={deepLinkSessionId}
        deepLinkMessageId={deepLinkMessageId}
      />
      <SupportTicketDrawer
        isOpen={isSupportOpen}
        onClose={() => setIsSupportOpen(false)}
        autoContext={{
          channel: pageContext.channel,
          pathname: pageContext.pathname,
          currentView: pageContext.currentView,
          activeCampaignId: pageContext.activeCampaignId,
          activeCampaignName: pageContext.activeCampaignName,
          activeCampaignStatus: pageContext.activeCampaignStatus,
          activeThreadKey: pageContext.activeThreadKey,
          activeSettingsSection: pageContext.activeSettingsSection,
        }}
        prefill={supportPrefill}
      />
      </div>,
      document.body
      )}
    </div>
  );
}

/**
 * Persistent global ScalePods AI Copilot wrapper mounted once across `/dashboard/*`.
 * Preserves active drawer session state across route transitions (e.g. Voice -> Credentials -> Email)
 * while omitting all overlays on `/dashboard/admin/**`.
 */
export function GlobalAiCopilotShell({ children }: { children: React.ReactNode }) {
  return (
    <AiCopilotProvider>
      {children}
      <Suspense fallback={null}>
        <GlobalCopilotOverlays />
      </Suspense>
    </AiCopilotProvider>
  );
}
