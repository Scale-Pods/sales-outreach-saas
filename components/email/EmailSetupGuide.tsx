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
  Minus,
  RefreshCw,
  RotateCcw,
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
  emitEmailGuideStep,
  highlightEmailGuideTarget,
  subscribeEmailSetupRefresh,
} from '@/lib/email/guide/guide-bus';
import {
  EMAIL_GUIDE_STEPS,
  countCompletedEmailSteps,
  getEmailGuideStep,
  type EmailAppTab,
} from '@/lib/email/guide/steps';
import {
  type EmailGuideState,
  type EmailGuideStatus,
  type EmailGuideStepId,
  type EmailSetupManualFlags,
  type EmailSetupStatus,
} from '@/lib/email/guide/types';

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

  const refreshStatus = useCallback(async (fresh = false) => {
    setIsRefreshing(true);
    try {
      const res = await fetch(`/api/email/setup-status${fresh ? '?fresh=1' : ''}`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Unable to load setup readiness');
      }
      setSetupStatus(data.status);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load setup readiness');
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      setIsLoading(true);
      try {
        const [guideRes, statusRes] = await Promise.all([
          fetch('/api/email/guide', { cache: 'no-store' }),
          fetch('/api/email/setup-status', { cache: 'no-store' }),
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
    return <Skeleton className="h-7 w-24 rounded-lg bg-white/[0.06]" />;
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
                ? 'bg-blue-600/20 border-blue-500/40 text-blue-200'
                : allDone
                  ? 'bg-[#111113] border-[#27272A] hover:border-zinc-600 text-zinc-300 hover:text-white'
                  : 'bg-emerald-500/10 border-emerald-500/30 hover:border-emerald-400/50 text-emerald-300'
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
        <TooltipContent className="bg-[#141821] text-slate-100 border border-white/[0.08] shadow-2xl text-xs">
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

  const { openCopilot, navigateInApp } = useAiCopilot();
  const [expandedKb, setExpandedKb] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);

  const currentStepId = guideState?.stepId ?? 'connect-inbox';
  const currentStep = useMemo(() => getEmailGuideStep(currentStepId), [currentStepId]);
  const currentIndex = EMAIL_GUIDE_STEPS.findIndex((s) => s.id === currentStep.id);

  const isCurrentComplete = useMemo(
    () => (setupStatus ? currentStep.isComplete(setupStatus) : false),
    [currentStep, setupStatus]
  );

  const attentionWarning = useMemo(
    () => (setupStatus && currentStep.needsAttention ? currentStep.needsAttention(setupStatus) : null),
    [currentStep, setupStatus]
  );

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

  // Reset expanded KB drawer when changing steps
  useEffect(() => {
    setExpandedKb(false);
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

  return (
    <>
      {/* Brand-New User Welcome Dialog */}
      <Dialog open={isWelcomeOpen} onOpenChange={(open) => !open && dismissWelcome()}>
        <DialogContent className="bg-[#141821] text-slate-100 border border-white/[0.08] shadow-2xl z-[120] max-w-lg p-6">
          <DialogHeader>
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600/20 border border-blue-500/30 text-blue-300">
              <Sparkles className="w-5 h-5" />
            </div>
            <DialogTitle className="text-lg font-semibold text-white tracking-tight">
              Welcome to ScalePods Email
            </DialogTitle>
            <DialogDescription className="text-xs text-zinc-400 leading-relaxed">
              Launch your first cold email campaign in ~10 minutes. Follow the 6-step guided setup
              anytime — nothing is locked, and you can jump between steps freely.
            </DialogDescription>
          </DialogHeader>

          <ol className="space-y-2 my-1">
            {EMAIL_GUIDE_STEPS.map((step) => (
              <li
                key={step.id}
                className="flex items-center gap-3 rounded-xl bg-[#0E1117] border border-white/[0.08] px-3 py-2"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600/20 text-[11px] font-semibold text-blue-300 tabular-nums">
                  {step.order}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-white truncate">{step.title}</p>
                  <p className="text-[11px] text-zinc-400 truncate">{step.subtitle}</p>
                </div>
                <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
                  {step.estimatedMinutes}m
                </span>
              </li>
            ))}
          </ol>

          <DialogFooter className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={dismissWelcome}
              className="text-xs font-medium text-zinc-400 hover:text-white transition-colors py-1.5"
            >
              Skip for now — reopen anytime via Setup Guide
            </button>
            <button
              type="button"
              onClick={startGuidedSetup}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0A84FF] hover:bg-blue-500 text-xs font-semibold text-white transition-colors"
            >
              Start Guided Setup
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Non-Blocking Floating Interactive Coach Card */}
      {isCoachOpen && (
        <aside
          ref={panelRef}
          aria-label="Email Setup Guide"
          style={
            pos
              ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' }
              : undefined
          }
          className="fixed bottom-4 left-3 right-3 md:bottom-auto md:left-auto md:top-[76px] md:right-6 md:w-[392px] z-[60] max-h-[calc(100vh-160px)] flex flex-col rounded-2xl bg-[#141821] text-slate-100 border border-white/[0.08] shadow-2xl overflow-hidden"
        >
          {/* Sticky Draggable Header */}
          <div
            onPointerDown={handleDragStart}
            onDoubleClick={() => setPos(null)}
            title="Drag to move · Double-click to reset position"
            className="flex items-center justify-between gap-2 px-4 py-3 bg-[#0E1117] border-b border-white/[0.08] select-none md:cursor-grab active:md:cursor-grabbing shrink-0"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-600/20 border border-blue-500/30 text-blue-300">
                <Compass className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold text-white truncate">
                    Email Setup Guide
                  </h2>
                  <Badge
                    variant="outline"
                    className="h-5 px-1.5 text-[10px] font-mono tabular-nums border-white/[0.08] bg-white/[0.05] text-zinc-200"
                  >
                    {completedCount}/{totalSteps}
                  </Badge>
                </div>
                <p className="text-[11px] text-zinc-400 truncate">
                  Step {currentStep.order} of {totalSteps} · ~{currentStep.estimatedMinutes} min
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void refreshStatus(true)}
                disabled={isRefreshing}
                aria-label="Refresh setup status"
                title="Run live check"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-white/[0.06] hover:text-white transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={minimizeCoach}
                aria-label="Minimize setup guide"
                title="Minimize"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-white/[0.06] hover:text-white transition-colors"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={minimizeCoach}
                aria-label="Close setup guide"
                title="Close (reopen anytime from header)"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:bg-white/[0.06] hover:text-white transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 6-Step Clickable Progress Rail */}
          <div className="px-4 py-2.5 bg-[#0E1117]/70 border-b border-white/[0.08] shrink-0">
            <div className="grid grid-cols-6 gap-1.5">
              {EMAIL_GUIDE_STEPS.map((step) => {
                const done = setupStatus ? step.isComplete(setupStatus) : false;
                const active = step.id === currentStep.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => selectStep(step.id)}
                    title={`${step.order}. ${step.title}`}
                    className={`flex items-center justify-center gap-1 h-7 rounded-md border text-[11px] font-medium tabular-nums transition-colors ${
                      active
                        ? 'bg-blue-600/20 border-blue-500/50 text-blue-200'
                        : done
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                          : 'bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white hover:bg-white/[0.06]'
                    }`}
                  >
                    {done ? (
                      <Check className="w-3 h-3 shrink-0" />
                    ) : (
                      <span>{step.order}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {isLoading && !setupStatus ? (
              <div className="space-y-3">
                <Skeleton className="h-5 w-48 bg-white/[0.06]" />
                <Skeleton className="h-16 w-full bg-white/[0.06]" />
                <Skeleton className="h-10 w-full bg-white/[0.06]" />
              </div>
            ) : (
              <>
                {error && (
                  <div className="flex items-start gap-2 rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-200">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                    <div className="flex-1 min-w-0">
                      <p>{error}</p>
                      <button
                        type="button"
                        onClick={() => void refreshStatus(true)}
                        className="mt-1 font-medium text-rose-300 underline hover:text-white"
                      >
                        Retry check
                      </button>
                    </div>
                  </div>
                )}

                {/* Step Header & Live Status Badge */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-white leading-snug">
                      {currentStep.order}. {currentStep.title}
                    </h3>
                    <p className="text-xs text-zinc-400 mt-0.5">{currentStep.subtitle}</p>
                  </div>
                  {attentionWarning ? (
                    <Badge
                      variant="outline"
                      className="shrink-0 bg-rose-500/15 text-rose-300 border-rose-500/30 text-[10px]"
                    >
                      Needs Reconnect
                    </Badge>
                  ) : isCurrentComplete ? (
                    <Badge
                      variant="outline"
                      className="shrink-0 bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px] gap-1"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      Completed
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="shrink-0 bg-amber-500/15 text-amber-300 border-amber-500/30 text-[10px] gap-1"
                    >
                      <Circle className="w-2.5 h-2.5" />
                      Needs Action
                    </Badge>
                  )}
                </div>

                {attentionWarning && (
                  <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-200">
                    {attentionWarning} — open Email Accounts to re-authorize.
                  </div>
                )}

                {/* Action Instructions */}
                <ol className="space-y-1.5 rounded-xl bg-[#0E1117] border border-white/[0.08] p-3">
                  {currentStep.instructions.map((line, i) => (
                    <li key={line} className="flex items-start gap-2 text-xs text-zinc-200 leading-relaxed">
                      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[10px] font-mono text-zinc-400 tabular-nums">
                        {i + 1}
                      </span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ol>

                {/* Pro Tip */}
                <div className="rounded-xl bg-blue-500/10 border border-blue-500/25 px-3 py-2 text-xs text-blue-200 leading-relaxed">
                  <span className="font-semibold text-blue-300">Tip: </span>
                  {currentStep.proTip}
                </div>

                {/* Hybrid Manual Confirmation Checkbox (Steps 2 & 6) */}
                {currentStep.manualConfirm && setupStatus && (
                  <label className="flex items-center gap-2.5 rounded-xl bg-[#0E1117] border border-white/[0.08] px-3 py-2.5 cursor-pointer hover:border-white/15 transition-colors">
                    <Checkbox
                      checked={setupStatus.manualFlags[currentStep.manualConfirm.flag]}
                      onCheckedChange={(checked) =>
                        void toggleManualFlag(
                          currentStep.manualConfirm!.flag,
                          checked === true
                        )
                      }
                    />
                    <span className="text-xs text-zinc-200">
                      {currentStep.manualConfirm.label}
                    </span>
                  </label>
                )}

                {/* Primary Jump + Highlight Action */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      navigateToStepTarget(
                        currentStep.targetTab,
                        currentStep.targetGuideAttr
                      )
                    }
                    className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-[#0A84FF] hover:bg-blue-500 text-xs font-semibold text-white transition-colors"
                  >
                    {currentStep.actionLabel}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  {currentStep.secondaryRoute && (
                    <Link
                      href={currentStep.secondaryRoute.href}
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-[#1C212C] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-200 transition-colors"
                    >
                      {currentStep.secondaryRoute.label}
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  )}
                </div>

                {/* Secondary Helpers: Read Full Guide + Ask ScalePods AI */}
                <div className="flex items-center gap-2">
                  {linkedArticles.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setExpandedKb((prev) => !prev)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-medium text-zinc-200 transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-blue-400" />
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
                    className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-medium text-zinc-200 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                    Ask ScalePods AI
                  </button>
                </div>

                {/* Expandable KB Article Reader rendered via SafeAiMarkdown */}
                {expandedKb && linkedArticles.length > 0 && (
                  <div className="rounded-xl bg-[#0E1117] border border-white/[0.08] p-3 space-y-3 max-h-64 overflow-y-auto">
                    {linkedArticles.map((article) => (
                      <div key={article.slug} className="space-y-1.5">
                        <p className="text-xs font-semibold text-white">{article.title}</p>
                        <div className="text-xs text-zinc-300 leading-relaxed">
                          <SafeAiMarkdown
                            content={article.content_md}
                            onNavigateInternal={(route: string) => navigateInApp(route)}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {allDone && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-200">
                    <span className="font-medium">All 6 setup steps complete!</span>
                    <button
                      type="button"
                      onClick={replayGuide}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300 hover:text-white"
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
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[#0E1117] border-t border-white/[0.08] shrink-0">
            <button
              type="button"
              disabled={currentIndex <= 0}
              onClick={() =>
                currentIndex > 0 && selectStep(EMAIL_GUIDE_STEPS[currentIndex - 1].id)
              }
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-medium text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Prev
            </button>

            <span className="text-[11px] text-zinc-400 tabular-nums">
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
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    : 'bg-white/[0.06] hover:bg-white/[0.12] text-zinc-100 border border-white/[0.08]'
                }`}
              >
                Next
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={minimizeCoach}
                className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[#0A84FF] hover:bg-blue-500 text-xs font-semibold text-white transition-colors"
              >
                Done
                <Check className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </aside>
      )}
    </>
  );
}
