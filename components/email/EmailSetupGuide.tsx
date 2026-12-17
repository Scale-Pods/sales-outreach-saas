'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Compass,
  ExternalLink,
  Loader2,
  Maximize2,
  RefreshCw,
  RotateCcw,
  Scan,
  Sparkles,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useAiCopilot } from '@/components/email/AiCopilotContext';
import { SafeAiMarkdown } from '@/components/email/SafeAiMarkdown';
import { BUNDLED_HELP_ARTICLES } from '@/lib/ai/kb/articles';
import {
  emitCampaignSubTab,
  emitEmailGuideStep,
  highlightEmailGuideTarget,
  subscribeEmailSetupRefresh,
} from '@/lib/email/guide/guide-bus';
import {
  EMAIL_GUIDE_STEPS,
  countCompletedEmailSteps,
  getEmailGuideStep,
  linkifyInternalDashboardRoutes,
  type EmailAppTab,
  getEmailGuidePrimaryLabel,
  getStepTasks,
  getNextIncompleteEmailStep,
} from '@/lib/email/guide/steps';
import {
  type EmailGuideState,
  type EmailGuideStatus,
  type EmailGuideStepId,
  type EmailSetupManualFlags,
  type EmailSetupStatus,
} from '@/lib/email/guide/types';
import { computeCoachAnchor, type CoachAnchor } from '@/lib/email/guide/anchor';

interface EmailGuideContextValue {
  guideState: EmailGuideState | null;
  setupStatus: EmailSetupStatus | null;
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
  completedCount: number;
  totalSteps: number;
  isCoachOpen: boolean;
  isWelcomeOpen: boolean;
  openCoach: (stepId?: EmailGuideStepId) => void;
  minimizeCoach: () => void;
  dismissWelcome: () => void;
  startGuidedSetup: () => void;
  selectStep: (stepId: EmailGuideStepId) => void;
  replayGuide: () => void;
  refreshStatus: (fresh?: boolean) => Promise<void>;
  toggleManualFlag: (flag: keyof EmailSetupManualFlags, checked: boolean) => Promise<void>;
  navigateToStepTarget: (tab: EmailAppTab, guideAttr: string) => void;
}

const EmailGuideContext = createContext<EmailGuideContextValue | null>(null);

const SETUP_STATUS_TIMEOUT_MS = 15_000;

export function useEmailGuide(): EmailGuideContextValue {
  const ctx = useContext(EmailGuideContext);
  if (!ctx) {
    throw new Error('useEmailGuide must be used inside EmailGuideProvider');
  }
  return ctx;
}

interface EmailGuideProviderProps {
  children: React.ReactNode;
  onNavigateTab: (tab: EmailAppTab) => void;
}

export function EmailGuideProvider({ children, onNavigateTab }: EmailGuideProviderProps) {
  const [guideState, setGuideState] = useState<EmailGuideState | null>(null);
  const [setupStatus, setSetupStatus] = useState<EmailSetupStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isWelcomeOpen, setIsWelcomeOpen] = useState(false);
  const welcomeEvaluatedRef = useRef(false);

  const patchGuideState = useCallback(
    async (patch: Partial<Pick<EmailGuideState, 'status' | 'stepId' | 'visitedStepIds'>>) => {
      setGuideState((prev) =>
        prev
          ? {
              ...prev,
              ...patch,
              updatedAt: new Date().toISOString(),
            }
          : prev
      );
      try {
        const res = await fetch('/api/email/guide', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success && data.state) {
          setGuideState(data.state);
        }
      } catch {
        // Optimistic state remains; non-fatal
      }
    },
    []
  );

  // Guards so the footer can never get stuck on "Checking...":
  // - only one request at a time (background polls skip while one is running)
  // - every request times out after SETUP_STATUS_TIMEOUT_MS
  // - a response older than the newest request is ignored
  // - background polls (fresh=false) never show the spinner
  const statusSeqRef = useRef(0);
  const inFlightRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      inFlightRef.current?.abort();
    };
  }, []);

  const refreshStatus = useCallback(async (fresh = false) => {
    if (inFlightRef.current) {
      if (!fresh) return; // a check is already running; skip this background poll
      inFlightRef.current.abort();
    }
    const seq = ++statusSeqRef.current;
    const controller = new AbortController();
    inFlightRef.current = controller;
    const timer = window.setTimeout(() => controller.abort(), SETUP_STATUS_TIMEOUT_MS);
    if (fresh) setIsRefreshing(true);
    try {
      const res = await fetch(`/api/email/setup-status${fresh ? '?fresh=1' : ''}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (!mountedRef.current || seq !== statusSeqRef.current) return;
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Unable to load setup readiness');
      }
      setSetupStatus(data.status);
      setError(null);
    } catch (err) {
      if (!mountedRef.current || seq !== statusSeqRef.current) return;
      const timedOut = err instanceof DOMException && err.name === 'AbortError';
      // A silent background poll that fails keeps the last good status.
      if (fresh || timedOut) {
        setError(
          timedOut
            ? 'Setup check is taking too long. Try again in a moment.'
            : err instanceof Error
              ? err.message
              : 'Unable to load setup readiness'
        );
      }
    } finally {
      window.clearTimeout(timer);
      if (seq === statusSeqRef.current) {
        inFlightRef.current = null;
        if (mountedRef.current) setIsRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      setIsLoading(true);
      try {
        const [guideRes, statusRes] = await Promise.all([
          fetch('/api/email/guide', {
            cache: 'no-store',
            signal: AbortSignal.timeout(SETUP_STATUS_TIMEOUT_MS),
          }),
          fetch('/api/email/setup-status', {
            cache: 'no-store',
            signal: AbortSignal.timeout(SETUP_STATUS_TIMEOUT_MS),
          }),
        ]);
        const guideData = await guideRes.json().catch(() => null);
        const statusData = await statusRes.json().catch(() => null);
        if (!active) return;

        const nextGuide: EmailGuideState =
          guideRes.ok && guideData?.success && guideData.state
            ? guideData.state
            : {
                status: 'unseen',
                stepId: 'connect-inbox',
                visitedStepIds: [],
                updatedAt: new Date().toISOString(),
              };

        const nextStatus: EmailSetupStatus | null =
          statusRes.ok && statusData?.success && statusData.status ? statusData.status : null;

        setGuideState(nextGuide);
        if (nextStatus) {
          setSetupStatus(nextStatus);
          setError(null);
        } else {
          setError(statusData?.error || 'Unable to check workspace setup status');
        }

        if (!welcomeEvaluatedRef.current) {
          welcomeEvaluatedRef.current = true;
          const isBrandNew =
            nextGuide.status === 'unseen' &&
            nextStatus !== null &&
            nextStatus.inboxes.total === 0 &&
            nextStatus.campaigns.total === 0;
          if (isBrandNew) {
            setIsWelcomeOpen(true);
          }
        }
      } catch {
        if (active) setError('Unable to load Email Setup Guide.');
      } finally {
        if (active) setIsLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const isCoachOpen = guideState?.status === 'active';

  useEffect(() => {
    emitEmailGuideStep(isCoachOpen && guideState ? guideState.stepId : null);
  }, [isCoachOpen, guideState]);

  // Poll readiness every 6s only while Coach is open and tab is visible
  useEffect(() => {
    if (!isCoachOpen) return;
    const unsub = subscribeEmailSetupRefresh(() => {
      void refreshStatus(true);
    });
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshStatus(false);
      }
    }, 6000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, [isCoachOpen, refreshStatus]);

  const openCoach = useCallback(
    (stepId?: EmailGuideStepId) => {
      setIsWelcomeOpen(false);
      const targetStep = stepId ?? guideState?.stepId ?? 'connect-inbox';
      void patchGuideState({ status: 'active', stepId: targetStep });
      void refreshStatus(true);
    },
    [guideState?.stepId, patchGuideState, refreshStatus]
  );

  const minimizeCoach = useCallback(() => {
    const completed = setupStatus ? countCompletedEmailSteps(setupStatus) : 0;
    const nextStatus: EmailGuideStatus =
      completed === EMAIL_GUIDE_STEPS.length ? 'completed' : 'minimized';
    void patchGuideState({ status: nextStatus });
  }, [patchGuideState, setupStatus]);

  const dismissWelcome = useCallback(() => {
    setIsWelcomeOpen(false);
    void patchGuideState({ status: 'skipped' });
  }, [patchGuideState]);

  const startGuidedSetup = useCallback(() => {
    setIsWelcomeOpen(false);
    void patchGuideState({
      status: 'active',
      stepId: 'connect-inbox',
      visitedStepIds: ['connect-inbox'],
    });
    onNavigateTab('fleet');
    window.setTimeout(() => highlightEmailGuideTarget('email-connect-inbox'), 220);
  }, [onNavigateTab, patchGuideState]);

  const selectStep = useCallback(
    (stepId: EmailGuideStepId) => {
      void patchGuideState({ status: 'active', stepId });
    },
    [patchGuideState]
  );

  const replayGuide = useCallback(() => {
    void patchGuideState({
      status: 'active',
      stepId: 'connect-inbox',
      visitedStepIds: ['connect-inbox'],
    });
    onNavigateTab('fleet');
    window.setTimeout(() => highlightEmailGuideTarget('email-connect-inbox'), 220);
  }, [onNavigateTab, patchGuideState]);

  const toggleManualFlag = useCallback(
    async (flag: keyof EmailSetupManualFlags, checked: boolean) => {
      const currentFlags: EmailSetupManualFlags = setupStatus?.manualFlags ?? {
        dnsVerified: false,
        uniboxReviewed: false,
      };
      const nextFlags: EmailSetupManualFlags = {
        ...currentFlags,
        [flag]: checked,
      };

      setSetupStatus((prev) =>
        prev ? { ...prev, manualFlags: nextFlags } : prev
      );

      try {
        const res = await fetch('/api/workspace/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: 'email.setup', value: nextFlags }),
        });
        if (!res.ok) {
          throw new Error('Failed to save confirmation');
        }
        await refreshStatus(true);
      } catch {
        toast.error('Could not save setup confirmation');
        setSetupStatus((prev) =>
          prev ? { ...prev, manualFlags: currentFlags } : prev
        );
      }
    },
    [refreshStatus, setupStatus?.manualFlags]
  );

  const navigateToStepTarget = useCallback(
    (tab: EmailAppTab, guideAttr: string) => {
      onNavigateTab(tab);
      window.setTimeout(() => {
        highlightEmailGuideTarget(guideAttr);
      }, 200);
    },
    [onNavigateTab]
  );

  const completedCount = useMemo(
    () => (setupStatus ? countCompletedEmailSteps(setupStatus) : 0),
    [setupStatus]
  );

  const value = useMemo<EmailGuideContextValue>(
    () => ({
      guideState,
      setupStatus,
      isLoading,
      isRefreshing,
      error,
      completedCount,
      totalSteps: EMAIL_GUIDE_STEPS.length,
      isCoachOpen,
      isWelcomeOpen,
      openCoach,
      minimizeCoach,
      dismissWelcome,
      startGuidedSetup,
      selectStep,
      replayGuide,
      refreshStatus,
      toggleManualFlag,
      navigateToStepTarget,
    }),
    [
      guideState,
      setupStatus,
      isLoading,
      isRefreshing,
      error,
      completedCount,
      isCoachOpen,
      isWelcomeOpen,
      openCoach,
      minimizeCoach,
      dismissWelcome,
      startGuidedSetup,
      selectStep,
      replayGuide,
      refreshStatus,
      toggleManualFlag,
      navigateToStepTarget,
    ]
  );

  return <EmailGuideContext.Provider value={value}>{children}</EmailGuideContext.Provider>;
}

export function EmailSetupGuideHeaderPill() {
  const {
    isLoading,
    completedCount,
    totalSteps,
    isCoachOpen,
    openCoach,
    minimizeCoach,
  } = useEmailGuide();

  if (isLoading) {
    return <Skeleton className="h-7 w-24 rounded-lg bg-tint/[0.06]" />;
  }

  const allDone = completedCount >= totalSteps;

  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => (isCoachOpen ? minimizeCoach() : openCoach())}
            aria-expanded={isCoachOpen}
            aria-label="Toggle Email Setup Guide"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors shrink-0 tabular-nums ${
              isCoachOpen
                ? 'bg-brand/20 border-brand/40 text-brand'
                : allDone
                  ? 'bg-surface-2 border-tint/[0.1] hover:border-tint/[0.2] text-fg-2 hover:text-fg'
                  : 'bg-success/10 border-success/30 hover:border-success/50 text-success'
            }`}
          >
            <Compass className="w-3.5 h-3.5 shrink-0" />
            {allDone ? (
              <span className="hidden sm:inline">Guide</span>
            ) : (
              <span>
                <span className="hidden sm:inline">Setup Guide · </span>
                {completedCount}/{totalSteps}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent className="sp-solid bg-surface text-fg border border-tint/[0.08] shadow-2xl text-xs">
          {allDone
            ? 'Reopen Email Setup Guide & KB walkthroughs'
            : `Email Setup Guide (${completedCount} of ${totalSteps} completed)`}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function EmailSetupGuide() {
  const {
    guideState,
    setupStatus,
    isLoading,
    isRefreshing,
    error,
    completedCount,
    totalSteps,
    isCoachOpen,
    isWelcomeOpen,
    minimizeCoach,
    dismissWelcome,
    startGuidedSetup,
    selectStep,
    replayGuide,
    refreshStatus,
    toggleManualFlag,
    navigateToStepTarget,
  } = useEmailGuide();

  const { openCopilot, navigateInApp, isOpen: isAiOpen } = useAiCopilot();
  const [expandedKb, setExpandedKb] = useState(false);
  const [activeTaskIndex, setActiveTaskIndex] = useState<number | null>(null);
  const [pathChoice, setPathChoice] = useState<Record<string, string>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      return JSON.parse(window.localStorage.getItem('sp.emailGuide.paths') || '{}') || {};
    } catch {
      return {};
    }
  });
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [hasOpenModal, setHasOpenModal] = useState(false);
  const [spotlightEnabled, setSpotlightEnabled] = useState(true);
  const [anchor, setAnchor] = useState<CoachAnchor | null>(null);
  const [moreHelpOpen, setMoreHelpOpen] = useState(false);
  const [spotRect, setSpotRect] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const prevAiOpenRef = useRef(isAiOpen);

  const currentStepId = guideState?.stepId ?? 'connect-inbox';
  const currentStep = useMemo(() => getEmailGuideStep(currentStepId), [currentStepId]);
  const currentIndex = EMAIL_GUIDE_STEPS.findIndex((s) => s.id === currentStep.id);
  const activePathId = currentStep.paths ? pathChoice[currentStep.id] ?? currentStep.paths[0].id : null;
  const activePath = currentStep.paths?.find((p) => p.id === activePathId) ?? null;
  const stepTasks = getStepTasks(currentStep, activePathId);
  const activeTask = activeTaskIndex !== null ? stepTasks[activeTaskIndex] ?? null : null;
  const effectiveGuideAttr = activeTask?.target ?? currentStep.targetGuideAttr;
  const choosePath = (id: string) => {
    setPathChoice((prev) => {
      const next = { ...prev, [currentStep.id]: id };
      try {
        window.localStorage.setItem('sp.emailGuide.paths', JSON.stringify(next));
      } catch {
        /* storage full or blocked: the choice just isn't remembered */
      }
      return next;
    });
    setActiveTaskIndex(null);
  };
  const showTask = (idx: number) => {
    const task = stepTasks[idx];
    if (!task) return;
    setActiveTaskIndex(idx);
    if (task.subTab) emitCampaignSubTab(task.subTab);
    navigateToStepTarget(currentStep.targetTab, task.target ?? currentStep.targetGuideAttr);
  };

  const isCurrentComplete = useMemo(
    () => (setupStatus ? currentStep.isComplete(setupStatus) : false),
    [currentStep, setupStatus]
  );

  const attentionWarning = useMemo(
    () => (setupStatus && currentStep.needsAttention ? currentStep.needsAttention(setupStatus) : null),
    [currentStep, setupStatus]
  );

  const nextStep = useMemo(
    () => (setupStatus && isCurrentComplete ? getNextIncompleteEmailStep(currentStep.id, setupStatus) : null),
    [currentStep.id, isCurrentComplete, setupStatus]
  );

  const primaryLabel = getEmailGuidePrimaryLabel(currentStep, setupStatus ?? null);

  // Toast when active step flips from incomplete -> complete
  const prevCompleteRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (!isCoachOpen || !setupStatus) {
      prevCompleteRef.current = null;
      return;
    }
    if (prevCompleteRef.current === false && isCurrentComplete) {
      toast.success(`Step ${currentStep.order} complete: ${currentStep.title}`);
    }
    prevCompleteRef.current = isCurrentComplete;
  }, [currentStep.order, currentStep.title, isCoachOpen, isCurrentComplete, setupStatus]);

  // Reset expanded KB drawer & sub-step index when changing steps
  useEffect(() => {
    setExpandedKb(false);
    setActiveTaskIndex(null);
    setMoreHelpOpen(false);
  }, [currentStep.id]);

  // Close/minimize on Escape while Coach is open
  useEffect(() => {
    if (!isCoachOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        minimizeCoach();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCoachOpen, minimizeCoach]);

  // Auto-minimize when ScalePods AI Drawer opens
  useEffect(() => {
    if (!prevAiOpenRef.current && isAiOpen && isCoachOpen) {
      minimizeCoach();
    }
    prevAiOpenRef.current = isAiOpen;
  }, [isAiOpen, isCoachOpen, minimizeCoach]);

  // Observe open modals ([role="dialog"][data-state="open"] or [data-email-modal="true"]) so coach auto-yields
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const checkModals = () => {
      if (isWelcomeOpen) {
        setHasOpenModal(false);
        return;
      }
      const openDialog = document.querySelector(
        '[role="dialog"][data-state="open"]:not([data-email-guide-welcome="true"]), [data-email-modal="true"]'
      );
      setHasOpenModal(Boolean(openDialog));
    };
    checkModals();
    const observer = new MutationObserver(checkModals);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-state', 'data-email-modal'],
    });
    return () => observer.disconnect();
  }, [isWelcomeOpen]);

  // Keep the card beside the highlighted element (never on top of it); fall back to the corner.
  useEffect(() => {
    if (!isCoachOpen || hasOpenModal || pos !== null || typeof window === 'undefined') {
      setAnchor(null);
      return;
    }
    let last = '';
    const measure = () => {
      const targetEl = document.querySelector<HTMLElement>(`[data-guide~="${effectiveGuideAttr}"]`);
      const panel = panelRef.current?.getBoundingClientRect();
      let next: CoachAnchor | null = null;
      if (targetEl && panel) {
        const r = targetEl.getBoundingClientRect();
        next = computeCoachAnchor(
          { left: r.left, top: r.top, width: r.width, height: r.height },
          { width: panel.width || 340, height: panel.height || 320 },
          { width: window.innerWidth, height: window.innerHeight }
        );
      }
      const key = next ? `${Math.round(next.left)},${Math.round(next.top)}` : 'none';
      if (key !== last) {
        last = key;
        setAnchor(next);
      }
    };
    const first = window.setTimeout(measure, 60);
    const timer = window.setInterval(measure, 300);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [effectiveGuideAttr, isCoachOpen, hasOpenModal, pos]);

  const linkedArticles = useMemo(
    () =>
      BUNDLED_HELP_ARTICLES.filter((art) =>
        currentStep.kbArticleSlugs.includes(art.slug)
      ),
    [currentStep.kbArticleSlugs]
  );

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (typeof window === 'undefined' || window.innerWidth < 768) return;
    if ((e.target as Element).closest('button, a, input, label')) return;
    const rect = panelRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };

    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      const w = rect.width || 380;
      const h = rect.height || 420;
      const nextX = Math.min(Math.max(12, ev.clientX - dragRef.current.dx), window.innerWidth - w - 12);
      const nextY = Math.min(Math.max(12, ev.clientY - dragRef.current.dy), window.innerHeight - Math.min(h, 160));
      setPos({ x: nextX, y: nextY });
    };

    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    e.preventDefault();
  };

  const handleAskAi = () => {
    minimizeCoach();
    openCopilot();
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('scalepods:ai-prefill', {
          detail: { prompt: currentStep.aiPrompt },
        })
      );
    }, 80);
  };

  const allDone = completedCount >= totalSteps;
  const showExpandedCoach = isCoachOpen && !hasOpenModal;
  const showSpotlight = showExpandedCoach && spotlightEnabled && !isAiOpen;
  const showMinimizedDock =
    (guideState?.status === 'minimized' || (isCoachOpen && hasOpenModal)) && !isWelcomeOpen;

  // Measure [data-guide="<activeTargetAttr>"] bounding box dynamically for non-blocking SVG spotlight
  useEffect(() => {
    if (!showSpotlight || typeof document === 'undefined') {
      setSpotRect(null);
      return;
    }

    let rafId = 0;
    let lastKey = '';

    const measure = () => {
      const targetEl = document.querySelector<HTMLElement>(
        `[data-guide~="${effectiveGuideAttr}"]`
      );
      if (!targetEl) {
        if (lastKey !== 'none') {
          lastKey = 'none';
          setSpotRect(null);
        }
      } else {
        const r = targetEl.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) {
          if (lastKey !== 'none') {
            lastKey = 'none';
            setSpotRect(null);
          }
        } else {
          const pad = 6;
          const next = {
            x: Math.round(r.left - pad),
            y: Math.round(r.top - pad),
            w: Math.round(r.width + pad * 2),
            h: Math.round(r.height + pad * 2),
          };
          const key = `${next.x},${next.y},${next.w},${next.h}`;
          if (key !== lastKey) {
            lastKey = key;
            setSpotRect(next);
          }
        }
      }
      rafId = window.requestAnimationFrame(measure);
    };

    measure();
    const onViewportChange = () => measure();
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [effectiveGuideAttr, showSpotlight]);

  return (
    <>
      {/* Brand-New User Welcome Dialog */}
      <Dialog open={isWelcomeOpen} onOpenChange={(open) => !open && dismissWelcome()}>
        <DialogContent
          data-email-guide-welcome="true"
          className="sp-solid bg-surface text-fg border border-tint/[0.08] shadow-2xl z-[120] max-w-lg p-6"
        >
          <DialogHeader>
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-brand/20 border border-brand/30 text-brand">
              <Sparkles className="w-5 h-5" />
            </div>
            <DialogTitle className="text-lg font-semibold text-fg tracking-tight">
              Welcome to ScalePods Email
            </DialogTitle>
            <DialogDescription className="text-xs text-fg-3 leading-relaxed">
              Launch your first cold email campaign in ~10 minutes. Follow the 6-step guided setup
              anytime — nothing is locked, and you can jump between steps freely.
            </DialogDescription>
          </DialogHeader>

          <ol className="space-y-2 my-1">
            {EMAIL_GUIDE_STEPS.map((step) => (
              <li
                key={step.id}
                className="flex items-center gap-3 rounded-xl bg-surface border border-tint/[0.08] px-3 py-2"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand/20 text-[11px] font-semibold text-brand tabular-nums">
                  {step.order}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-fg truncate">{step.title}</p>
                  <p className="text-[11px] text-fg-3 truncate">{step.subtitle}</p>
                </div>
                <span className="text-[11px] text-fg-3 tabular-nums shrink-0">
                  {step.estimatedMinutes}m
                </span>
              </li>
            ))}
          </ol>

          <DialogFooter className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={dismissWelcome}
              className="text-xs font-medium text-fg-3 hover:text-fg transition-colors py-1.5"
            >
              Skip for now — reopen anytime via Setup Guide
            </button>
            <button
              type="button"
              onClick={() => {
                setSpotlightEnabled(true);
                startGuidedSetup();
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white transition-colors"
            >
              Start Guided Setup with Spotlight
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Non-Blocking Cinematic Spotlight Dim Layer (100% pass-through clicks, z-[25] < z-50 modals) */}
      {showSpotlight && (
        <svg
          className="pointer-events-none fixed inset-0 z-[25] h-full w-full transition-opacity duration-300"
          aria-hidden="true"
        >
          <defs>
            <mask id="email-guide-spotlight-mask">
              <rect width="100%" height="100%" fill="white" />
              {spotRect && (
                <rect
                  x={spotRect.x}
                  y={spotRect.y}
                  width={spotRect.w}
                  height={spotRect.h}
                  rx={12}
                  fill="black"
                  className="transition-all duration-300"
                />
              )}
            </mask>
          </defs>
          <rect
            width="100%"
            height="100%"
            fill="rgba(3, 5, 10, 0.56)"
            mask="url(#email-guide-spotlight-mask)"
          />
          {spotRect && (
            <rect
              x={spotRect.x}
              y={spotRect.y}
              width={spotRect.w}
              height={spotRect.h}
              rx={12}
              fill="none"
              stroke={isCurrentComplete ? '#34D399' : '#6366F1'}
              strokeWidth={2}
              strokeOpacity={0.9}
              className="transition-all duration-300"
            />
          )}
        </svg>
      )}

      {/* Non-Blocking Floating Interactive Coach Card */}
      {showExpandedCoach && (
        <aside
          ref={panelRef}
          aria-label="Email Setup Guide"
          style={
            pos
              ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' }
              : anchor
                ? { left: anchor.left, top: anchor.top, right: 'auto', bottom: 'auto' }
                : undefined
          }
          data-anchor-side={anchor?.side ?? 'corner'}
          className="fixed inset-x-0 bottom-0 z-[35] flex max-h-[85dvh] flex-col overflow-hidden rounded-t-2xl border border-line bg-surface pb-[env(safe-area-inset-bottom)] text-fg shadow-xl transition-[left,top] duration-200 ease-out sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-[360px] sm:max-h-[min(80vh,620px)] sm:rounded-2xl sm:pb-0 lg:w-[380px]"
        >
          <div className="flex justify-center pt-2 sm:hidden" aria-hidden="true">
            <span className="h-1 w-9 rounded-full bg-tint/[0.15]" />
          </div>
          {/* Sticky Draggable Header */}
          <div
            onPointerDown={handleDragStart}
            onDoubleClick={() => setPos(null)}
            title="Drag to move · double-click to put it back"
            className="flex items-center justify-between gap-2 px-4 py-3 bg-surface border-b border-tint/[0.08] select-none md:cursor-grab active:md:cursor-grabbing shrink-0"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                <Compass className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold text-fg truncate">
                    Setup guide
                  </h2>
                  <Badge
                    variant="outline"
                    className="h-5 px-1.5 text-[10px] tabular-nums border-line bg-tint/[0.05] text-fg-2"
                  >
                    {completedCount}/{totalSteps}
                  </Badge>
                </div>
                <p className="text-[11px] text-fg-3 truncate">
                  Step {currentStep.order} of {totalSteps} · ~{currentStep.estimatedMinutes} min
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setSpotlightEnabled((prev) => !prev)}
                aria-pressed={spotlightEnabled}
                aria-label={spotlightEnabled ? 'Disable Spotlight focus' : 'Enable Spotlight focus'}
                title={spotlightEnabled ? 'Spotlight focus: ON' : 'Spotlight focus: OFF'}
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                  spotlightEnabled
                    ? 'bg-brand/10 text-brand'
                    : 'text-fg-3 hover:bg-tint/[0.06] hover:text-fg'
                }`}
              >
                <Scan className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void refreshStatus(true)}
                disabled={isRefreshing}
                aria-label="Refresh setup status"
                title="Run live check"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-3 hover:bg-tint/[0.06] hover:text-fg transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={minimizeCoach}
                aria-label="Close setup guide"
                title="Close (reopen anytime from header)"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-3 hover:bg-tint/[0.06] hover:text-fg transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Slim progress: one segment per step, click to jump */}
          <div className="px-4 pt-2.5 pb-1 shrink-0" role="list" aria-label="Setup steps">
            <div className="flex items-center gap-1">
              {EMAIL_GUIDE_STEPS.map((step) => {
                const done = setupStatus ? step.isComplete(setupStatus) : false;
                const active = step.id === currentStep.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    role="listitem"
                    onClick={() => selectStep(step.id)}
                    title={`${step.order}. ${step.title}${done ? ' (done)' : ''}`}
                    aria-label={`Step ${step.order}: ${step.title}${done ? ', done' : ''}`}
                    aria-current={active ? 'step' : undefined}
                    className="flex-1 py-1.5 group"
                  >
                    <span
                      className={`block h-1.5 rounded-full transition-colors ${
                        active ? 'bg-brand' : done ? 'bg-success' : 'bg-tint/[0.12] group-hover:bg-tint/[0.2]'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {isLoading && !setupStatus ? (
              <div className="space-y-3">
                <Skeleton className="h-5 w-48 bg-tint/[0.06]" />
                <Skeleton className="h-16 w-full bg-tint/[0.06]" />
                <Skeleton className="h-10 w-full bg-tint/[0.06]" />
              </div>
            ) : (
              <>
                {error && (
                  <div className="flex items-start gap-2 rounded-xl bg-danger/10 border border-danger/30 px-3 py-2 text-xs text-danger">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-danger" />
                    <div className="flex-1 min-w-0">
                      <p>{error}</p>
                      <button
                        type="button"
                        onClick={() => void refreshStatus(true)}
                        className="mt-1 font-medium text-danger underline hover:text-fg"
                      >
                        Retry check
                      </button>
                    </div>
                  </div>
                )}

                {/* Step Header & Live Status Badge */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-fg leading-snug">
                      {currentStep.order}. {currentStep.title}
                    </h3>
                    <p className="text-xs text-fg-3 mt-0.5">{currentStep.subtitle}</p>
                  </div>
                  {attentionWarning ? (
                    <Badge
                      variant="outline"
                      className="shrink-0 bg-danger/15 text-danger border-danger/30 text-[10px]"
                    >
                      {currentStep.id === 'connect-inbox' ? 'Needs reconnect' : 'Needs inbox'}
                    </Badge>
                  ) : isCurrentComplete ? (
                    <Badge
                      variant="outline"
                      className="shrink-0 bg-success/15 text-success border-success/30 text-[10px] gap-1"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      Completed
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="shrink-0 bg-warning/15 text-warning border-warning/30 text-[10px] gap-1"
                    >
                      <Circle className="w-2.5 h-2.5" />
                      Needs action
                    </Badge>
                  )}
                </div>

                {attentionWarning && (
                  <div className="rounded-xl bg-danger/10 border border-danger/30 px-3 py-2 text-xs text-danger">
                    {attentionWarning}
                    {currentStep.id === 'connect-inbox' ? '. Use Reconnect inbox below to sign in to them again.' : ''}
                  </div>
                )}

                {/* Choose a path (e.g. Gmail vs another provider): only that path's steps show */}
                {currentStep.paths && currentStep.paths.length > 0 && (
                  <div role="radiogroup" aria-label="Which email do you use?" className="space-y-1.5">
                    <p className="text-[11px] font-medium text-fg-3">Which email do you use?</p>
                    <div className="grid gap-1.5">
                      {currentStep.paths.map((path) => {
                        const selected = path.id === activePathId;
                        return (
                          <button
                            key={path.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => choosePath(path.id)}
                            className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                              selected ? 'border-brand bg-brand/[0.06]' : 'border-line hover:bg-tint/[0.04]'
                            }`}
                          >
                            <span
                              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                                selected ? 'border-brand' : 'border-fg-3/50'
                              }`}
                            >
                              {selected && <span className="h-1.5 w-1.5 rounded-full bg-brand" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5 text-xs font-medium text-fg">
                                {path.label}
                                {path.badge && !path.comingSoon && (
                                  <span className="rounded bg-success/10 px-1.5 py-px text-[10px] font-medium text-success">{path.badge}</span>
                                )}
                                {path.comingSoon && (
                                  <span className="rounded bg-tint/[0.08] px-1.5 py-px text-[10px] font-medium text-fg-3">Coming soon</span>
                                )}
                              </span>
                              <span className="block truncate text-[11px] text-fg-3">{path.hint}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* What to do: one numbered list; "Show me" points at the thing on the page */}
                {stepTasks.length > 0 && (
                  <ol className="space-y-2" aria-label="What to do">
                    {stepTasks.map((task, i) => {
                      const canShow = Boolean(task.target || task.subTab);
                      const isShown = activeTaskIndex === i;
                      return (
                        <li key={`${currentStep.id}-${activePathId ?? ''}-${i}`} className="flex items-start gap-2.5">
                          <span
                            className={`mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold tabular-nums ${
                              isShown ? 'bg-brand-solid text-white' : 'bg-tint/[0.07] text-fg-2'
                            }`}
                          >
                            {i + 1}
                          </span>
                          <div className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-fg">
                            {task.text}
                            {canShow && (
                              <button
                                type="button"
                                onClick={() => showTask(i)}
                                className="ml-1.5 inline-flex items-center gap-0.5 whitespace-nowrap text-[11.5px] font-medium text-brand hover:underline"
                              >
                                Show me
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}

                {/* Links for the chosen path (e.g. Google app passwords) */}
                {activePath?.links && activePath.links.length > 0 && (
                  <ul className="space-y-1 rounded-lg bg-tint/[0.03] px-3 py-2">
                    {activePath.links.map((l) => (
                      <li key={l.href}>
                        <a
                          href={l.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-start gap-1 text-[11.5px] text-brand hover:underline"
                        >
                          <span>{l.label}</span>
                          <ExternalLink className="mt-0.5 w-3 h-3 shrink-0" />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Hybrid Manual Confirmation Checkbox (Steps 2 & 6) */}
                {currentStep.manualConfirm && setupStatus && (() => {
                  const isUniboxLocked =
                    currentStep.id === 'unibox-ai' &&
                    setupStatus.campaigns.active === 0 &&
                    setupStatus.messaging.outboundSent === 0;
                  return (
                    <div className="space-y-1.5">
                      <label
                        className={`flex items-center gap-2.5 rounded-xl bg-surface border border-tint/[0.08] px-3 py-2.5 transition-colors ${
                          isUniboxLocked
                            ? 'opacity-50 cursor-not-allowed'
                            : 'cursor-pointer hover:border-tint/15'
                        }`}
                      >
                        <Checkbox
                          disabled={isUniboxLocked}
                          checked={setupStatus.manualFlags[currentStep.manualConfirm.flag]}
                          onCheckedChange={(checked) => {
                            if (isUniboxLocked) return;
                            void toggleManualFlag(
                              currentStep.manualConfirm!.flag,
                              checked === true
                            );
                          }}
                        />
                        <span className="text-xs text-fg">
                          {currentStep.manualConfirm.label}
                        </span>
                      </label>
                      {isUniboxLocked && (
                        <p className="text-[11px] text-warning px-1">
                          Launch your first campaign in Step 5 to unlock final Unibox sign-off.
                        </p>
                      )}
                    </div>
                  );
                })()}

                {/* Primary Jump + Highlight Action */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (activeTask?.subTab) {
                        emitCampaignSubTab(activeTask.subTab);
                      }
                      navigateToStepTarget(
                        currentStep.targetTab,
                        effectiveGuideAttr
                      );
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white transition-colors"
                  >
                    {primaryLabel}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  {nextStep && (
                    <button
                      type="button"
                      onClick={() => selectStep(nextStep.id)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-success hover:opacity-90 text-xs font-semibold text-white transition-colors"
                    >
                      Next step: {nextStep.title}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}

                </div>

                {/* Tips, links, full article and AI help stay folded away until asked for */}
                <div className="border-t border-line pt-2">
                  <button
                    type="button"
                    onClick={() => setMoreHelpOpen((v) => !v)}
                    aria-expanded={moreHelpOpen}
                    className="w-full flex items-center justify-between text-[11.5px] font-medium text-fg-3 hover:text-fg py-1"
                  >
                    <span>More help</span>
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${moreHelpOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {moreHelpOpen && (
                    <div className="pt-2 space-y-3">
                {/* Pro Tip */}
                <div className="rounded-xl bg-brand/10 border border-brand/25 px-3 py-2 text-xs text-brand leading-relaxed">
                  <span className="font-semibold text-brand">Tip: </span>
                  {currentStep.proTip}
                </div>

                {/* Resource Quick Links (In-App Tabs & External Consoles) */}
                {currentStep.resourceLinks && currentStep.resourceLinks.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {currentStep.resourceLinks.map((resLink) =>
                      resLink.external ? (
                        <a
                          key={resLink.href}
                          href={resLink.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-tint/[0.04] hover:bg-tint/[0.08] border border-tint/[0.08] text-[11px] font-medium text-fg transition-colors"
                        >
                          <span>{resLink.label}</span>
                          <ExternalLink className="w-3 h-3 text-fg-3 shrink-0" />
                        </a>
                      ) : (
                        <button
                          key={`${resLink.label}-${resLink.href}`}
                          type="button"
                          onClick={() => navigateInApp(resLink.href)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-brand/10 hover:bg-brand/20 border border-brand/25 text-[11px] font-medium text-brand transition-colors"
                        >
                          <span>{resLink.label}</span>
                          <ArrowRight className="w-3 h-3 shrink-0" />
                        </button>
                      )
                    )}
                  </div>
                )}

                {/* Secondary Helpers: Read Full Guide + Ask ScalePods AI */}
                <div className="flex items-center gap-2">
                  {linkedArticles.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setExpandedKb((prev) => !prev)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg bg-tint/[0.04] hover:bg-tint/[0.08] border border-tint/[0.08] text-[11px] font-medium text-fg transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-brand" />
                      {expandedKb ? 'Hide full guide' : 'Read full guide'}
                      {expandedKb ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleAskAi}
                    className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg bg-tint/[0.04] hover:bg-tint/[0.08] border border-tint/[0.08] text-[11px] font-medium text-fg transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-success" />
                    Ask ScalePods AI
                  </button>
                </div>

                {/* Expandable KB Article Reader rendered via SafeAiMarkdown */}
                {expandedKb && linkedArticles.length > 0 && (
                  <div className="rounded-xl bg-surface border border-tint/[0.08] p-3 space-y-3 max-h-64 overflow-y-auto">
                    {linkedArticles.map((article) => (
                      <div key={article.slug} className="space-y-1.5">
                        <p className="text-xs font-semibold text-fg">{article.title}</p>
                        <div className="text-xs text-fg-2 leading-relaxed">
                          <SafeAiMarkdown
                            content={linkifyInternalDashboardRoutes(article.content_md)}
                            onNavigateInternal={(route: string) => navigateInApp(route)}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                    </div>
                  )}
                </div>

                {allDone && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-success/10 border border-success/30 px-3 py-2 text-xs text-success">
                    <span className="font-medium">You're all set up. Your first campaign is ready to go.</span>
                    <button
                      type="button"
                      onClick={replayGuide}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-success hover:text-fg"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Replay
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Sticky Footer Navigation */}
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-surface border-t border-tint/[0.08] shrink-0">
            <button
              type="button"
              disabled={currentIndex <= 0}
              onClick={() =>
                currentIndex > 0 && selectStep(EMAIL_GUIDE_STEPS[currentIndex - 1].id)
              }
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-tint/[0.04] hover:bg-tint/[0.08] border border-tint/[0.08] text-xs font-medium text-fg disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Prev
            </button>

            <span className="text-[11px] text-fg-3 tabular-nums">
              {isRefreshing ? (
                <span className="inline-flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" /> Checking...
                </span>
              ) : (
                `${completedCount} of ${totalSteps} done`
              )}
            </span>

            {currentIndex < EMAIL_GUIDE_STEPS.length - 1 ? (
              <button
                type="button"
                onClick={() => selectStep(EMAIL_GUIDE_STEPS[currentIndex + 1].id)}
                className={`inline-flex items-center gap-1 h-8 px-3 rounded-lg text-xs font-semibold transition-colors ${
                  isCurrentComplete
                    ? 'bg-success text-white hover:opacity-90'
                    : 'bg-tint/[0.06] hover:bg-tint/[0.12] text-fg border border-tint/[0.08]'
                }`}
              >
                Next
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={minimizeCoach}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white transition-colors"
              >
                Done
                <Check className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </aside>
      )}

      {/* Compact Minimized Dock Chip */}
      {showMinimizedDock && (
        <div className="fixed bottom-20 left-4 md:bottom-5 md:left-[240px] z-30 flex items-center gap-2 rounded-full bg-surface text-fg border border-tint/[0.08] px-3 py-1.5 shadow-xl">
          <Compass className="w-3.5 h-3.5 text-brand shrink-0" />
          <span className="text-xs font-medium text-fg truncate max-w-[200px] tabular-nums">
            Step {currentStep.order}/{totalSteps}: {currentStep.title}
          </span>
          <button
            type="button"
            onClick={() => selectStep(currentStep.id)}
            aria-label="Expand setup guide"
            className="inline-flex items-center gap-1 rounded-full bg-brand/20 hover:bg-brand/30 border border-brand/30 px-2 py-0.5 text-[11px] font-medium text-brand transition-colors"
          >
            <Maximize2 className="w-3 h-3" />
            Expand
          </button>
        </div>
      )}
    </>
  );
}
