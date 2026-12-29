'use client';

import { openUpgrade } from '@/components/platform/upgrade-modal';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  X,
  Plus,
  History,
  BookOpen,
  AlertTriangle,
  Zap,
  Trash2,
  PanelRightClose,
  RotateCcw,
  MoreHorizontal,
  UploadCloud,
  LifeBuoy,
  ArrowDown,
  Activity,
  Mail,
  Send,
  Search,
  Phone,
  ShieldCheck,
  Loader2,
  CornerDownLeft,
  Pencil,
  MessageSquare,
} from 'lucide-react';
import { LogoMark } from '@/components/brand/logo';
import type { PageContext } from '@/lib/email/ai-ops-agent';
import { SafeAiMarkdown } from '@/components/email/SafeAiMarkdown';
import {
  SourcesAndArticleModal,
  SupportConsentModal,
} from '@/components/email/AiDrawerModals';
import { redactSupportTranscript, sanitizeMarkdownHref } from '@/lib/ai/ui/markdown-safety';
import { ToolTimeline } from '@/components/ai/ToolTimeline';
import { MessageBubble } from '@/components/ai/MessageBubble';
import { Composer } from '@/components/ai/Composer';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  AiMessageRecord,
  DrawerSourceItem,
  MessageRuntimeMeta,
  PendingAttachment,
  StreamStepItem,
} from '@/components/ai/types';
import { CreditCoin } from '@/components/platform/credit-coin';
import { ATTACHMENT_TYPES_LABEL } from '@/lib/ai/attachment-types';

interface ScalePodsAiDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onStreamingChange?: (streaming: boolean) => void;
  pageContext: PageContext;
  deepLinkSessionId?: string | null;
  deepLinkMessageId?: string | null;
}

const WIDTH_STORAGE_KEY = 'scalepods_ai_drawer_width';
const DEFAULT_WIDTH = 500;
const MIN_WIDTH = 380;
const MAX_WIDTH = 780;

const MODEL_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'gpt-6.1-terra', label: 'gpt-6.1-terra' },
  { value: 'claude-haiku-5-5', label: 'claude-haiku-5-5' },
  { value: 'gpt-6-luna', label: 'gpt-6-luna' },
];

export function ScalePodsAiDrawer({
  isOpen,
  onClose,
  onStreamingChange,
  pageContext,
  deepLinkSessionId,
  deepLinkMessageId,
}: ScalePodsAiDrawerProps) {
  const router = useRouter();
  const [drawerWidth, setDrawerWidth] = useState<number>(DEFAULT_WIDTH);
  const [isResizing, setIsResizing] = useState(false);

  const [sessions, setSessions] = useState<any[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessageRecord[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);

  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  const [creditSummary, setCreditSummary] = useState<{
    available: number;
    balance: number;
    freeUsedToday: number;
    freeDailyLimit: number;
  } | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>('auto');
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [sessionCreditsUsed, setSessionCreditsUsed] = useState<number>(0);
  const [contextPinned, setContextPinned] = useState<boolean>(false);
  const [contextCleared, setContextCleared] = useState<boolean>(false);
  const [msgMetaById, setMsgMetaById] = useState<Record<string, MessageRuntimeMeta>>({});
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const [streamSteps, setStreamSteps] = useState<StreamStepItem[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [thinkingElapsedMs, setThinkingElapsedMs] = useState(0);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isUserScrolledUp, setIsUserScrolledUp] = useState(false);

  const [executingMsgId, setExecutingMsgId] = useState<string | null>(null);
  const [sourcesModalList, setSourcesModalList] = useState<DrawerSourceItem[] | null>(null);
  const [supportModalData, setSupportModalData] = useState<{
    subject: string;
    redactedBody: string;
    autoContext: Record<string, any>;
  } | null>(null);
  const [supportNotice, setSupportNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryPayload, setRetryPayload] = useState<{
    message: string;
    attachmentIds: string[];
    confirmMetered?: boolean;
    idempotencyKey: string;
  } | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const abortControllerRef = useRef<AbortController | null>(null);
  const dragCounterRef = useRef<number>(0);
  const activeSourcesTriggerRef = useRef<HTMLElement | null>(null);
  const lastDeepLinkRef = useRef<string | null>(null);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      const id = window.setTimeout(() => composerInputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!showHeaderMenu) return;
    const onOutside = (e: MouseEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setShowHeaderMenu(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [showHeaderMenu]);

  useEffect(() => {
    if (!isSending || streamingText) {
      setThinkingElapsedMs(0);
      return;
    }
    const start = Date.now();
    const t = setInterval(() => setThinkingElapsedMs(Date.now() - start), 250);
    return () => clearInterval(t);
  }, [isSending, streamingText]);

  const navigateInApp = useCallback(
    (rawRoute: string) => {
      const check = sanitizeMarkdownHref(rawRoute);
      if (!check.safe) return;
      if (check.href.split(/[?#]/)[0] === '/dashboard/billing' && !window.location.pathname.startsWith('/dashboard/billing')) {
        openUpgrade();
        return;
      }
      const isOnEmailPage =
        typeof window !== 'undefined' && window.location.pathname.startsWith('/dashboard/email');

      if (check.kind === 'tab' && check.tabTarget) {
        if (isOnEmailPage) {
          window.dispatchEvent(
            new CustomEvent('scalepods:navigate', { detail: { tab: check.tabTarget } })
          );
          return;
        }
        router.push(`/dashboard/email?tab=${encodeURIComponent(check.tabTarget)}`);
        return;
      }

      if (check.href.startsWith('/dashboard/email') && isOnEmailPage) {
        try {
          const u = new URL(check.href, window.location.origin);
          const tab = u.searchParams.get('section') || u.searchParams.get('tab');
          if (tab) {
            window.dispatchEvent(new CustomEvent('scalepods:navigate', { detail: { tab } }));
          }
        } catch {}
      }
      router.push(check.href);
    },
    [router]
  );

  const refreshCredits = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/credits');
      const data = await res.json();
      if (res.ok && data?.ok && data.credits) {
        setCreditSummary({
          available: Number(data.credits.available ?? 0),
          balance: Number(data.credits.balance ?? 0),
          freeUsedToday: Number(data.credits.free_chat_count_today ?? 0),
          freeDailyLimit: 60,
        });
      }
    } catch {
      // Non-blocking credit header refresh
    }
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(WIDTH_STORAGE_KEY);
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!isNaN(parsed)) {
          const maxCap =
            typeof window !== 'undefined' ? Math.min(MAX_WIDTH, window.innerWidth - 40) : MAX_WIDTH;
          setDrawerWidth(Math.max(MIN_WIDTH, Math.min(maxCap, parsed)));
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e: MouseEvent) => {
      const maxCap = Math.min(MAX_WIDTH, window.innerWidth - 40);
      const nextWidth = Math.max(MIN_WIDTH, Math.min(maxCap, window.innerWidth - e.clientX));
      setDrawerWidth(nextWidth);
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      document.body.style.userSelect = '';
      try {
        localStorage.setItem(WIDTH_STORAGE_KEY, String(drawerWidth));
      } catch {}
    };

    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing, drawerWidth]);

  useEffect(() => {
    const handlePrefill = (e: Event) => {
      const prompt = (e as CustomEvent<{ prompt?: string }>).detail?.prompt;
      if (typeof prompt === 'string' && prompt.trim()) {
        setInput(prompt);
      }
    };
    window.addEventListener('scalepods:ai-prefill', handlePrefill);
    return () => window.removeEventListener('scalepods:ai-prefill', handlePrefill);
  }, []);

  const loadSession = useCallback(async (sessionId?: string | null) => {
    try {
      const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
      const res = await fetch(`/api/email/ai-agent/sessions${qs}`);
      const data = await res.json();
      if (data.success) {
        setSessions(data.sessions || []);
        setActiveSessionId(data.activeSessionId || null);
        setMessages(data.messages || []);
      }
    } catch (err) {
      console.error('Failed loading AI agent sessions:', err);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    refreshCredits();
    if (
      deepLinkSessionId &&
      lastDeepLinkRef.current !== `${deepLinkSessionId}:${deepLinkMessageId || ''}`
    ) {
      lastDeepLinkRef.current = `${deepLinkSessionId}:${deepLinkMessageId || ''}`;
      (async () => {
        try {
          const res = await fetch(
            `/api/email/ai-agent/sessions/${encodeURIComponent(deepLinkSessionId)}`
          );
          const data = await res.json();
          if (res.ok && data.success) {
            setActiveSessionId(data.session?.id || deepLinkSessionId);
            setMessages(data.messages || []);
            if (deepLinkMessageId) {
              setHighlightedMsgId(deepLinkMessageId);
              window.setTimeout(() => {
                const el = document.querySelector(
                  `[data-ai-message-id="${deepLinkMessageId}"]`
                );
                el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }, 120);
            }
            loadSession(data.session?.id || deepLinkSessionId);
            return;
          }
        } catch {}
        loadSession(activeSessionId);
      })();
      return;
    }
    loadSession(activeSessionId);
  }, [isOpen, deepLinkSessionId, deepLinkMessageId, loadSession, refreshCredits]);

  // Stick to bottom only when user hasn't scrolled up
  useEffect(() => {
    if (isOpen && !deepLinkMessageId && !isUserScrolledUp) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, streamingText, isSending, isOpen, deepLinkMessageId, isUserScrolledUp]);

  const handleChatScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsUserScrolledUp(distanceFromBottom > 80);
  };

  const scrollToLatest = () => {
    setIsUserScrolledUp(false);
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleNewChat = () => {
    setActiveSessionId(null);
    setMessages([]);
    setPendingAttachments([]);
    setShowHistory(false);
    setShowHeaderMenu(false);
    setErrorMsg(null);
    setIsUserScrolledUp(false);
  };

  const handleResetWidth = () => {
    setDrawerWidth(DEFAULT_WIDTH);
    setShowHeaderMenu(false);
    try {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(DEFAULT_WIDTH));
    } catch {}
  };

  const uploadSingleFile = async (file: File) => {
    setErrorMsg(null);
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (activeSessionId) formData.append('sessionId', activeSessionId);

      if (file.size > 4 * 1024 * 1024) throw new Error(`${file.name} is over the 4 MB limit.`);
      const res = await fetch('/api/email/ai-agent/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || `Failed uploading ${file.name}`);
      }

      if (data.sessionId && !activeSessionId) {
        setActiveSessionId(data.sessionId);
      }

      if (data.upload.kind === 'audio' && data.upload.extracted_text) {
        setInput((prev) => `${prev ? `${prev}\n` : ''}${data.upload.extracted_text}`);
      } else {
        setPendingAttachments((prev) => [...prev, data.upload]);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'File upload failed');
    } finally {
      setIsUploading(false);
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageItem = items.find((item) => item.type.startsWith('image/'));
    if (imageItem) {
      const blob = imageItem.getAsFile();
      if (blob) {
        e.preventDefault();
        const pastedFile = new File([blob], `screenshot-${Date.now()}.png`, {
          type: blob.type || 'image/png',
        });
        await uploadSingleFile(pastedFile);
      }
    }
  };

  const handleToggleVoice = async () => {
    setErrorMsg(null);
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Browser audio recording is not supported on this origin.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const audioBlob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (audioBlob.size === 0) return;

        setIsTranscribing(true);
        try {
          const fd = new FormData();
          fd.append('audio', audioBlob, 'voice-note.webm');
          const res = await fetch('/api/email/ai-agent/transcribe', {
            method: 'POST',
            body: fd,
          });
          const data = await res.json();
          if (!res.ok || !data.success) {
            throw new Error(data.error || 'Voice transcription failed');
          }
          if (data.text) {
            setInput((prev) => `${prev ? `${prev} ` : ''}${data.text}`);
          }
        } catch (err: any) {
          setErrorMsg(err?.message || 'Voice transcription failed');
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Microphone access denied or unavailable.');
    }
  };

  const handleStopStream = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  };

  const handleSendPrompt = useCallback(
    async (
      promptText?: string,
      opts?: { confirmMetered?: boolean; retryKey?: string; explicitAttachmentIds?: string[] }
    ) => {
      const text = (promptText ?? input).trim();
      const attachmentsToSend = promptText ? [] : pendingAttachments;
      const attachmentIds = opts?.explicitAttachmentIds ?? attachmentsToSend.map((a) => a.id);
      if ((!text && attachmentIds.length === 0) || isSending || isUploading) return;

      const effectiveMsg = text || 'Please analyze the attached file or screenshot.';
      const idempotencyKey =
        opts?.retryKey ||
        (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `turn_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);

      setErrorMsg(null);
      setRetryPayload(null);
      setIsUserScrolledUp(false);
      if (!promptText) {
        setInput('');
        setPendingAttachments([]);
      }
      setIsSending(true);
      setStreamSteps([]);
      setStreamingText('');

      const controller = new AbortController();
      abortControllerRef.current = controller;

      const tempUserMsg: AiMessageRecord = {
        id: `temp-${Date.now()}`,
        role: 'user',
        content: effectiveMsg,
        attachments: attachmentsToSend,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, tempUserMsg]);

      let liveSources: DrawerSourceItem[] = [];
      let liveNavActions: Array<{ route: string; label: string; reason?: string }> = [];
      let liveUpgradeAction: { label: string; prompt: string; confirmMetered: true } | null = null;
      let liveUsage: MessageRuntimeMeta['usage'] | undefined;
      let liveTier: 'free_chat' | 'metered_agent' | undefined;
      let liveLowCreditNotice = false;

      try {
        const res = await fetch('/api/email/ai/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          signal: controller.signal,
          body: JSON.stringify({
            sessionId: activeSessionId,
            message: effectiveMsg,
            attachmentIds,
            pageContext,
            preferredModel: selectedModel !== 'auto' ? selectedModel : undefined,
            confirmMetered: opts?.confirmMetered === true,
            idempotencyKey,
            stream: true,
          }),
        });

        const contentType = res.headers.get('content-type') || '';
        if (!res.ok) {
          let errText = 'AI agent failed to respond';
          try {
            const errJson = await res.json();
            errText = errJson.error || errText;
          } catch {}
          throw new Error(errText);
        }

        if (contentType.includes('text/event-stream') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let resolvedSessionId = activeSessionId;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';

            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const jsonStr = line.slice(5).trim();
              if (!jsonStr) continue;

              let ev: any;
              try {
                ev = JSON.parse(jsonStr);
              } catch {
                continue;
              }

              if (ev.type === 'step' && ev.label) {
                setStreamSteps((prev) => {
                  const idx = ev.id ? prev.findIndex((s) => s.id === ev.id) : -1;
                  const entry: StreamStepItem = {
                    id: ev.id,
                    label: ev.label,
                    status: (ev.status || 'running') as StreamStepItem['status'],
                    tier: ev.tier,
                    durationMs: ev.durationMs,
                    input: ev.input,
                    output: ev.output,
                    error: ev.error,
                  };
                  if (idx >= 0) {
                    const next = [...prev];
                    next[idx] = entry;
                    return next;
                  }
                  return [...prev, entry];
                });
              } else if (ev.type === 'step_start' && ev.label) {
                setStreamSteps((prev) => [...prev, { label: ev.label, status: 'running' }]);
              } else if (ev.type === 'step_done' && ev.label) {
                setStreamSteps((prev) => {
                  const idx = prev.findIndex((s) => s.status === 'running');
                  if (idx >= 0) {
                    const next = [...prev];
                    next[idx] = { ...next[idx], label: ev.label, status: 'done' };
                    return next;
                  }
                  return [...prev, { label: ev.label, status: 'done' }];
                });
              } else if (ev.type === 'token' && typeof ev.delta === 'string') {
                setStreamingText((prev) => prev + ev.delta);
              } else if (ev.type === 'reset') {
                setStreamingText('');
              } else if (ev.type === 'sources' && Array.isArray(ev.sources)) {
                liveSources = ev.sources;
              } else if (ev.type === 'nav' && ev.route && ev.label) {
                liveNavActions = [
                  ...liveNavActions,
                  { route: ev.route, label: ev.label, reason: ev.reason },
                ];
              } else if (ev.type === 'upgrade_action' && ev.action) {
                liveUpgradeAction = ev.action;
              } else if (ev.type === 'usage' && ev.usage) {
                liveUsage = ev.usage;
                liveTier = ev.usage.tier;
                if (typeof ev.usage.creditsCharged === 'number' && ev.usage.creditsCharged > 0) {
                  setSessionCreditsUsed((c) => c + Number(ev.usage.creditsCharged || 0));
                }
                if (typeof ev.usage.creditsRemaining === 'number') {
                  setCreditSummary((prev) => ({
                    available: ev.usage.creditsRemaining,
                    balance: ev.usage.creditsRemaining,
                    freeUsedToday: ev.usage.freeUsedToday ?? prev?.freeUsedToday ?? 0,
                    freeDailyLimit: ev.usage.freeDailyLimit ?? prev?.freeDailyLimit ?? 60,
                  }));
                } else if (typeof ev.usage.freeUsedToday === 'number') {
                  setCreditSummary((prev) =>
                    prev
                      ? {
                          ...prev,
                          freeUsedToday: ev.usage.freeUsedToday,
                          freeDailyLimit: ev.usage.freeDailyLimit ?? prev.freeDailyLimit,
                        }
                      : prev
                  );
                }
              } else if (ev.type === 'done') {
                if (ev.active_model || ev.model_used) {
                  setActiveModel(ev.active_model || ev.model_used);
                }
                if (ev.sessionId) {
                  resolvedSessionId = ev.sessionId;
                  setActiveSessionId(ev.sessionId);
                }
                if (ev.tier) liveTier = ev.tier;
                if (ev.usage) liveUsage = ev.usage;
                if (Array.isArray(ev.sources)) liveSources = ev.sources;
                if (Array.isArray(ev.navActions)) liveNavActions = ev.navActions;
                if (ev.upgradeAction !== undefined) liveUpgradeAction = ev.upgradeAction;
                if (ev.lowCreditNotice === true) liveLowCreditNotice = true;
                if (typeof ev.usage?.creditsRemaining === 'number') {
                  setCreditSummary((prev) => ({
                    available: ev.usage.creditsRemaining,
                    balance: ev.usage.creditsRemaining,
                    freeUsedToday: ev.usage.freeUsedToday ?? prev?.freeUsedToday ?? 0,
                    freeDailyLimit: ev.usage.freeDailyLimit ?? prev?.freeDailyLimit ?? 60,
                  }));
                }
                if (ev.messageId) {
                  setMsgMetaById((prev) => ({
                    ...prev,
                    [ev.messageId]: {
                      tier: liveTier,
                      usage: liveUsage,
                      navActions: liveNavActions,
                      upgradeAction: liveUpgradeAction,
                      lowCreditNotice: liveLowCreditNotice,
                      sources: liveSources,
                    },
                  }));
                }
              } else if (ev.type === 'error') {
                throw new Error(ev.message || 'Streaming error');
              }
            }
          }

          if (resolvedSessionId) {
            await loadSession(resolvedSessionId);
          }
        } else {
          const data = await res.json();
          if (!data.success) {
            throw new Error(data.error || 'AI agent failed to respond');
          }
          if (data.active_model || data.model_used) {
            setActiveModel(data.active_model || data.model_used);
          }
          setActiveSessionId(data.sessionId);
          if (data.assistantMessage?.id) {
            setMsgMetaById((prev) => ({
              ...prev,
              [data.assistantMessage.id]: {
                tier: data.tier,
                usage: data.usage,
                navActions: data.navActions || [],
                upgradeAction: data.upgradeAction || null,
                lowCreditNotice: data.lowCreditNotice === true,
                sources: data.sources || [],
              },
            }));
          }
          setMessages((prev) => [
            ...prev.filter((m) => m.id !== tempUserMsg.id),
            data.userMessage,
            data.assistantMessage,
          ]);
          loadSession(data.sessionId);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          setStreamingText((currentPartial) => {
            if (currentPartial.trim()) {
              setMessages((prev) => [
                ...prev,
                {
                  id: `aborted-${Date.now()}`,
                  role: 'assistant',
                  content: currentPartial,
                  stopped: true,
                  created_at: new Date().toISOString(),
                },
              ]);
            }
            return '';
          });
          refreshCredits();
        } else {
          setErrorMsg(err?.message || 'Failed contacting ScalePods AI');
          setRetryPayload({
            message: effectiveMsg,
            attachmentIds,
            confirmMetered: opts?.confirmMetered,
            idempotencyKey,
          });
        }
      } finally {
        abortControllerRef.current = null;
        setIsSending(false);
        setStreamSteps([]);
        setStreamingText('');
      }
    },
    [
      input,
      pendingAttachments,
      isSending,
      isUploading,
      activeSessionId,
      pageContext,
      selectedModel,
      loadSession,
      refreshCredits,
    ]
  );

  const handleDecision = useCallback(
    async (
      messageId: string,
      decision: 'approve' | 'cancel',
      opts?: { actionIndex?: number; approveAll?: boolean }
    ) => {
      setExecutingMsgId(messageId);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/email/ai-agent/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messageId,
            decision,
            ...(typeof opts?.actionIndex === 'number' ? { actionIndex: opts.actionIndex } : {}),
            ...(opts?.approveAll ? { approveAll: true } : {}),
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to resolve action');
        }

        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  action_status: data.action_status,
                  action_statuses: data.action_statuses || m.action_statuses,
                  execution_summary: data.summary,
                }
              : m
          )
        );

        if (decision === 'approve') {
          window.dispatchEvent(
            new CustomEvent('scalepods:data-mutated', {
              detail: {
                scope: data.scope || 'all',
                campaignId: data.campaignId || null,
                affected: data.affected || null,
              },
            })
          );
          router.refresh();
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'Execution failed');
      } finally {
        setExecutingMsgId(null);
      }
    },
    [router]
  );

  useEffect(() => {
    onStreamingChange?.(isSending);
  }, [isSending, onStreamingChange]);

  const handleFeedback = useCallback(
    async (messageId: string, rating: 'up' | 'down', reason?: string) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, feedback: rating } : m)));
      await fetch('/api/ai/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: activeSessionId || 'ephemeral',
          messageId,
          rating,
          ...(reason?.trim() ? { reason: reason.trim() } : {}),
        }),
      }).catch(() => {});
    },
    [activeSessionId]
  );

  const handleOpenSupportForMsg = useCallback(
    (msg: AiMessageRecord) => {
      const redactedBody = redactSupportTranscript(msg.content || '');
      setSupportModalData({
        subject: `AI Copilot Assistance (${pageContext.channel || 'email'})`,
        redactedBody,
        autoContext: {
          channel: pageContext.channel || 'email',
          sessionId: activeSessionId,
          messageId: msg.id,
          currentPath: pageContext.currentPath || pageContext.pathname,
          model: msg.model_used || activeModel,
        },
      });
    },
    [pageContext, activeSessionId, activeModel]
  );

  const contextBreadcrumb = [
    pageContext.channel
      ? pageContext.channel.charAt(0).toUpperCase() + pageContext.channel.slice(1)
      : 'Workspace',
    pageContext.currentView && pageContext.currentView !== pageContext.channel
      ? pageContext.currentView.charAt(0).toUpperCase() + pageContext.currentView.slice(1)
      : null,
    pageContext.activeCampaignName
      ? pageContext.activeCampaignName
      : pageContext.activeCampaignId
      ? 'Campaign'
      : null,
    pageContext.activeCampaignSubTab
      ? pageContext.activeCampaignSubTab.charAt(0).toUpperCase() +
        pageContext.activeCampaignSubTab.slice(1)
      : null,
    pageContext.activeCampaignSubTab === 'editor' && pageContext.activeStepOrder
      ? `Step ${pageContext.activeStepOrder}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const starterCards = (() => {
    const activeDomain =
      pageContext.activeDomain || (pageContext.channel === 'leads' ? 'leads' : 'email');
    if (activeDomain === 'voice') {
      return [
        {
          icon: Phone,
          title: 'Set up voice calling',
          description: 'Guides you through connecting voice keys and phone numbers',
          prompt: 'How do I set up voice calling for my workspace?',
          sendImmediately: true,
        },
        {
          icon: ShieldCheck,
          title: 'Open Credentials page',
          description: 'Jumps directly to your workspace API keys',
          prompt: 'Take me to Credentials',
          sendImmediately: true,
        },
        {
          icon: Zap,
          title: 'Understand voice & AI credits',
          description: 'Explains how call minutes and AI actions are billed',
          prompt: 'How do AI Copilot credits work?',
          sendImmediately: true,
        },
        {
          icon: Activity,
          title: 'Audit voice workspace health',
          description: 'Checks active assistants, trunks, and recent call errors',
          prompt: 'Check workspace health and recent activity',
          sendImmediately: true,
        },
      ];
    }
    if (String(activeDomain) === 'whatsapp' || pageContext.pathname?.startsWith('/dashboard/whatsapp')) {
      return [
        {
          icon: MessageSquare,
          title: 'Plan a WhatsApp follow-up flow',
          description: 'Drafts compliant template messages for your leads',
          prompt: 'Draft a WhatsApp follow-up sequence for ',
          sendImmediately: false,
        },
        {
          icon: Activity,
          title: 'How did my campaigns do?',
          description: 'Sent, read, replies and failures from your own numbers',
          prompt: 'How did my WhatsApp campaigns do?',
          sendImmediately: true,
        },
        {
          icon: Mail,
          title: 'Cross-channel email + WhatsApp',
          description: 'Suggests how to combine email replies with WhatsApp',
          prompt: 'How should I pair email outreach with WhatsApp?',
          sendImmediately: true,
        },
        {
          icon: Zap,
          title: 'Review AI credit usage',
          description: 'Shows current balance and free daily chat allowance',
          prompt: 'How do AI Copilot credits work?',
          sendImmediately: true,
        },
      ];
    }
    if (pageContext.pathname?.startsWith('/dashboard/crm') || pageContext.pathname?.startsWith('/dashboard/outreach')) {
      return [
        {
          icon: Activity,
          title: 'Move someone to a stage',
          description: 'Shows a card first, then updates the CRM',
          prompt: 'Move this person to meeting booked: ',
          sendImmediately: false,
        },
        {
          icon: Search,
          title: 'Find a person',
          description: 'By name, company, email or phone number',
          prompt: 'Find in my leads: ',
          sendImmediately: false,
        },
        {
          icon: Send,
          title: 'Prepare an outreach',
          description: 'Email and WhatsApp together, saved as a draft',
          prompt: 'Prepare an email and WhatsApp outreach for the lead list ',
          sendImmediately: false,
        },
        {
          icon: Zap,
          title: 'Review AI credit usage',
          description: 'Shows current balance and free daily chat allowance',
          prompt: 'How do AI Copilot credits work?',
          sendImmediately: true,
        },
      ];
    }
    if (activeDomain === 'lead_discovery' || activeDomain === 'leads') {
      return [
        {
          icon: Search,
          title: 'Compare Apollo, Hunter & PDL',
          description: 'Shows preview vs reveal credit costs across all 3 providers',
          prompt: 'How do Apollo, Hunter & PDL credits work?',
          sendImmediately: true,
        },
        {
          icon: ShieldCheck,
          title: 'Verify leads before sending',
          description: 'Explains what email checks cost and the 30-day free recheck',
          prompt: 'How does Reoon lead verification work before sending?',
          sendImmediately: true,
        },
        {
          icon: Send,
          title: 'Draft a sequence for these leads',
          description: 'Pre-fills a 3-step campaign prompt you can customize',
          prompt: 'Create a 3-step cold email campaign targeting ',
          sendImmediately: false,
        },
        {
          icon: Mail,
          title: 'Check sending inbox capacity',
          description: 'Lists active inboxes and remaining daily send limits',
          prompt: 'Check my connected email accounts',
          sendImmediately: true,
        },
      ];
    }
    if (pageContext.currentView === 'unibox') {
      return [
        {
          icon: MessageSquare,
          title: 'Configure AI Reply Agent',
          description: 'Reviews autopilot delay, tone, and approval settings',
          prompt: 'Check my AI Reply Agent settings and status',
          sendImmediately: true,
        },
        {
          icon: Mail,
          title: 'Draft a reply to a prospect',
          description: 'Fills the composer so you can paste their email',
          prompt: 'Draft a concise, high-converting reply to: ',
          sendImmediately: false,
        },
        {
          icon: Activity,
          title: 'Check reply sync health',
          description: 'Verifies IMAP sync status and recent inbound errors',
          prompt: 'Check my connected email accounts',
          sendImmediately: true,
        },
        {
          icon: Zap,
          title: 'Manage OOO & auto-replies',
          description: 'Explains how auto-pause and OOO resume work',
          prompt: 'How does stop_on_auto_reply work?',
          sendImmediately: true,
        },
      ];
    }
    return [
      {
        icon: Activity,
        title: "Why isn't my campaign sending?",
        description: 'Runs 11 delivery checks and shows what to fix',
        prompt: 'Why is my campaign not sending? Run 11-point diagnostics',
        sendImmediately: true,
      },
      {
        icon: Mail,
        title: 'Check inbox & worker health',
        description: 'Lists connected accounts, daily limits, and reconnect alerts',
        prompt: 'Check workspace Email quotas, inboxes, and worker health',
        sendImmediately: true,
      },
      {
        icon: Send,
        title: 'Draft a multi-step campaign',
        description: 'Pre-fills a campaign brief you can tailor to your ICP',
        prompt: 'Create a 3-step SaaS outreach draft campaign for ',
        sendImmediately: false,
      },
      {
        icon: Search,
        title: 'Find B2B leads to contact',
        description: 'Opens Lead Discovery with 0-credit preview mode',
        prompt: 'Open Lead Discovery',
        sendImmediately: true,
      },
    ];
  })();

  // Collapse consecutive identical user messages into one entry with duplicateCount
  const groupedMessages = React.useMemo(() => {
    const out: Array<{ msg: AiMessageRecord; duplicateCount: number }> = [];
    for (const m of messages) {
      const prev = out[out.length - 1];
      if (
        m.role === 'user' &&
        prev &&
        prev.msg.role === 'user' &&
        prev.msg.content.trim() === m.content.trim() &&
        (!m.attachments || m.attachments.length === 0) &&
        (!prev.msg.attachments || prev.msg.attachments.length === 0)
      ) {
        prev.duplicateCount += 1;
      } else {
        out.push({ msg: m, duplicateCount: 1 });
      }
    }
    return out;
  }, [messages]);

  const isOutOfCreditsError =
    Boolean(errorMsg) && /credit|balance|insufficient|402/i.test(errorMsg || '');

  const drawerContent = (
    <>
      <div
        aria-hidden={!isOpen}
        className={`fixed inset-0 z-[320] flex justify-end transition-opacity duration-200 ease-out ${
          isOpen
            ? 'opacity-100 pointer-events-auto bg-black/40'
            : 'opacity-0 pointer-events-none bg-transparent'
        }`}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <aside
          aria-label="ScalePods AI Operations Assistant"
          onDragEnter={(e) => {
            e.preventDefault();
            dragCounterRef.current += 1;
            if (e.dataTransfer?.types?.includes('Files')) {
              setIsDraggingFile(true);
            }
          }}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={(e) => {
            e.preventDefault();
            dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
            if (dragCounterRef.current === 0) setIsDraggingFile(false);
          }}
          onDrop={async (e) => {
            // a drop on the message box was already taken by it
            const taken = e.isDefaultPrevented();
            e.preventDefault();
            dragCounterRef.current = 0;
            setIsDraggingFile(false);
            if (taken) return;
            const files = Array.from(e.dataTransfer.files || []);
            for (const f of files) await uploadSingleFile(f);
          }}
          style={{
            width: isOpen ? `${drawerWidth}px` : '0px',
            maxWidth: '100vw',
          }}
          className={`relative h-full bg-surface border-l border-line flex flex-col shadow-2xl overflow-hidden ${
            isResizing ? '' : 'transition-[width,opacity] duration-200 ease-out'
          } ${isOpen ? 'opacity-100' : 'opacity-0 border-l-0'}`}
        >
          {isDraggingFile && (
            <div className="absolute inset-0 z-50 bg-canvas border-2 border-dashed border-brand/70 m-2 rounded-xl flex flex-col items-center justify-center gap-2 pointer-events-none">
              <div className="w-11 h-11 rounded-full bg-brand/15 border border-transparent flex items-center justify-center text-brand">
                <UploadCloud className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-fg">Drop image or document to attach</p>
              <p className="text-xs text-fg-3">{ATTACHMENT_TYPES_LABEL}, up to 4 MB</p>
            </div>
          )}

          {/* Left-edge drag resize handle */}
          {isOpen && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize ScalePods AI panel"
              aria-valuenow={drawerWidth}
              aria-valuemin={MIN_WIDTH}
              aria-valuemax={MAX_WIDTH}
              onMouseDown={() => setIsResizing(true)}
              className={`absolute left-0 top-0 bottom-0 w-2 cursor-col-resize z-30 flex items-center justify-center group ${
                isResizing ? 'bg-brand/20' : 'hover:bg-brand/15'
              }`}
              title="Drag to resize panel"
            >
              <div
                className={`w-0.5 h-10 rounded-full transition-colors ${
                  isResizing ? 'bg-brand' : 'bg-surface-3 group-hover:bg-brand'
                }`}
              />
            </div>
          )}

          {/* Clean Grouped Header */}
          <header className="px-3.5 py-2.5 border-b border-line flex items-center justify-between gap-2 bg-canvas shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <LogoMark size={28} />
              <div className="min-w-0">
                <h2 className="text-[13.5px] font-semibold text-fg leading-tight truncate">
                  ScalePods AI
                </h2>
                <p className="text-[11px] text-fg-3 truncate">
                  {contextBreadcrumb}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {creditSummary && (
                <button
                  type="button"
                  onClick={() => navigateInApp('/dashboard/billing')}
                  title={`Credits used this conversation: ${sessionCreditsUsed.toFixed(2)} cr · Remaining: ${creditSummary.available.toFixed(2)} cr`}
                  className={`inline-flex items-center gap-1 h-7 px-2 rounded-full border text-[11px] font-mono tabular-nums transition-colors ${
                    creditSummary.available < 10
                      ? 'border-transparent bg-warning/10 text-warning'
                      : 'border-line bg-surface-2 hover:border-line-strong text-fg-2'
                  }`}
                >
                  <CreditCoin size={14} />
                  <span>{creditSummary.available.toFixed(2)} cr</span>
                </button>
              )}

              <Select value={selectedModel} onValueChange={setSelectedModel}>
                <SelectTrigger
                  aria-label="Select AI model"
                  title="Auto uses gpt-6-luna for quick questions and gpt-6.1-terra for screenshots, files and troubleshooting"
                  className="h-7 w-[92px] sm:w-[112px] px-2 rounded-lg bg-surface-2 border-line text-[11px] text-fg-2 font-mono"
                >
                  <SelectValue placeholder="Auto" />
                </SelectTrigger>
                <SelectContent className="sp-solid z-[340] bg-surface text-fg border border-line shadow-xl">
                  {MODEL_OPTIONS.map((m) => (
                    <SelectItem key={m.value} value={m.value} className="text-[11.5px] font-mono">
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <button
                type="button"
                onClick={handleNewChat}
                aria-label="New chat"
                title="New chat"
                className="hidden min-[420px]:inline-flex w-7 h-7 rounded-lg bg-surface-2 border border-line text-fg-2 hover:text-fg items-center justify-center transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                aria-label="Chat history"
                aria-expanded={showHistory}
                title="Chat history"
                className={`hidden min-[420px]:inline-flex w-7 h-7 rounded-lg border items-center justify-center transition-colors ${
                  showHistory
                    ? 'bg-brand/15 border-transparent text-brand'
                    : 'bg-surface-2 border-line text-fg-2 hover:text-fg'
                }`}
              >
                <History className="w-3.5 h-3.5" />
              </button>

              <div className="relative" ref={headerMenuRef}>
                <button
                  type="button"
                  onClick={() => setShowHeaderMenu((prev) => !prev)}
                  aria-haspopup="menu"
                  aria-expanded={showHeaderMenu}
                  aria-label="Panel options"
                  title="More options"
                  className="w-7 h-7 rounded-lg bg-surface-2 border border-line text-fg-2 hover:text-fg inline-flex items-center justify-center transition-colors"
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                </button>

                {showHeaderMenu && (
                  <div
                    role="menu"
                    className="absolute right-0 top-9 w-48 rounded-xl border border-line bg-surface shadow-xl py-1.5 z-50 text-[12px]"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleNewChat}
                      className="min-[420px]:hidden w-full px-3 py-1.5 text-left text-fg hover:bg-surface-2 flex items-center gap-2"
                    >
                      <Plus className="w-3.5 h-3.5 text-fg-3" />
                      <span>New chat</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowHeaderMenu(false);
                        setShowHistory((v) => !v);
                      }}
                      className="min-[420px]:hidden w-full px-3 py-1.5 text-left text-fg hover:bg-surface-2 flex items-center gap-2"
                    >
                      <History className="w-3.5 h-3.5 text-fg-3" />
                      <span>Chat history</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowHeaderMenu(false);
                        window.dispatchEvent(new CustomEvent('scalepods:open-support'));
                      }}
                      className="w-full px-3 py-1.5 text-left text-fg hover:bg-surface-2 flex items-center gap-2"
                    >
                      <LifeBuoy className="w-3.5 h-3.5 text-brand" />
                      <span>Help &amp; Support</span>
                    </button>
                    <Link
                      href="/help"
                      target="_blank"
                      role="menuitem"
                      onClick={() => setShowHeaderMenu(false)}
                      className="w-full px-3 py-1.5 text-left text-fg hover:bg-surface-2 flex items-center gap-2"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-brand" />
                      <span>Help Center Docs</span>
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleResetWidth}
                      className="w-full px-3 py-1.5 text-left text-fg hover:bg-surface-2 flex items-center gap-2"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-fg-3" />
                      <span>Reset panel width</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Hide AI panel"
                title="Hide panel (Cmd+K)"
                className="w-7 h-7 rounded-lg bg-surface-2 border border-line text-fg-2 hover:text-fg inline-flex items-center justify-center transition-colors"
              >
                <PanelRightClose className="w-3.5 h-3.5" />
              </button>
            </div>
          </header>

          {/* Session History Panel */}
          {showHistory && (
            <div className="border-b border-line bg-canvas p-3 max-h-52 overflow-y-auto space-y-1 shrink-0">
              <div className="flex items-center justify-between text-[11px] font-medium text-fg-3 px-2 pb-1">
                <span>Recent sessions</span>
                <span className="font-mono text-[10.5px]">30-day retention</span>
              </div>
              {sessions.length === 0 ? (
                <div className="text-xs text-fg-3 px-2 py-2">No previous chats yet.</div>
              ) : (
                sessions.map((s) => (
                  <div
                    key={s.id}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                      s.id === activeSessionId
                        ? 'bg-brand/15 text-brand border border-transparent'
                        : 'text-fg-2 hover:bg-surface-2'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSessionId(s.id);
                        loadSession(s.id);
                        setShowHistory(false);
                      }}
                      className="flex-1 text-left truncate"
                    >
                      {s.title || 'Untitled Chat'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/email/ai-agent/sessions?id=${s.id}`, { method: 'DELETE' });
                        if (s.id === activeSessionId) handleNewChat();
                        loadSession(s.id === activeSessionId ? null : activeSessionId);
                      }}
                      aria-label="Delete session"
                      className="text-fg-3 hover:text-danger ml-2"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Chat Thread */}
          <div className="relative flex-1 min-h-0 flex flex-col">
            <div
              ref={scrollContainerRef}
              onScroll={handleChatScroll}
              role="log"
              aria-live="polite"
              aria-label="ScalePods AI conversation"
              className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5"
            >
              {messages.length === 0 ? (
                <div className="py-6 space-y-6 max-w-md mx-auto">
                  <div className="text-center space-y-2">
                    <LogoMark size={40} className="mx-auto" />
                    <h3 className="text-[15px] font-semibold text-fg">
                      How can ScalePods AI help?
                    </h3>
                    <p className="text-[12.5px] text-fg-3 leading-relaxed">
                      Ask product questions, diagnose campaign delivery, or stage draft sequences and workspace updates for your approval.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {starterCards.map((card) => {
                      const Icon = card.icon;
                      return (
                        <button
                          key={card.title}
                          type="button"
                          onClick={() => {
                            if (card.sendImmediately) {
                              handleSendPrompt(card.prompt);
                            } else {
                              setInput(card.prompt);
                              composerInputRef.current?.focus();
                            }
                          }}
                          className="p-3 rounded-xl bg-surface-2/80 border border-line hover:border-brand/40 hover:bg-surface-2 text-left transition-colors space-y-1.5 group"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Icon className="w-4 h-4 text-brand" />
                            <span
                              title={card.sendImmediately ? 'Sends immediately' : 'Fills composer to edit'}
                              className="text-fg-4 group-hover:text-fg-2 transition-colors"
                            >
                              {card.sendImmediately ? (
                                <CornerDownLeft className="w-3 h-3" />
                              ) : (
                                <Pencil className="w-3 h-3" />
                              )}
                            </span>
                          </div>
                          <div className="text-[12.5px] font-medium text-fg group-hover:text-brand transition-colors">
                            {card.title}
                          </div>
                          <div className="text-[11px] text-fg-3 line-clamp-2 leading-snug">
                            {card.description}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                groupedMessages.map(({ msg, duplicateCount }, idx) => {
                  const isUser = msg.role === 'user';
                  const isLatestAssistant = !isUser && idx === groupedMessages.length - 1;
                  const showAvatar = !isUser && (idx === 0 || groupedMessages[idx - 1]?.msg.role === 'user');
                  const prevUserPrompt =
                    idx > 0 && groupedMessages[idx - 1]?.msg.role === 'user'
                      ? String(groupedMessages[idx - 1].msg.content || '')
                      : '';

                  return (
                    <MessageBubble
                      key={msg.id}
                      msg={msg}
                      duplicateCount={duplicateCount}
                      showAvatar={showAvatar}
                      isLatestAssistant={isLatestAssistant}
                      isHighlighted={highlightedMsgId === msg.id}
                      isBusy={isSending}
                      hideSuggestions={input.trim().length > 0}
                      executingMsgId={executingMsgId}
                      runtimeMeta={msgMetaById[msg.id]}
                      activeSessionId={activeSessionId}
                      currentPath={
                        (typeof window !== 'undefined' && window.location.pathname) ||
                        pageContext.currentPath ||
                        '/dashboard/email'
                      }
                      prevUserPrompt={prevUserPrompt}
                      onNavigateInternal={navigateInApp}
                      onSendPrompt={handleSendPrompt}
                      onEditUserMessage={(txt) => {
                        setInput(txt);
                        composerInputRef.current?.focus();
                      }}
                      onDecision={handleDecision}
                      onEditAction={(pa) => {
                        setInput(`Update the staged "${pa.entity_label || pa.name || pa.campaign_name || pa.type}" action: `);
                        composerInputRef.current?.focus();
                      }}
                      onFeedback={handleFeedback}
                      onRegenerate={(prompt) => handleSendPrompt(prompt)}
                      onOpenSourcesModal={(list, el) => {
                        activeSourcesTriggerRef.current = el;
                        setSourcesModalList(list);
                      }}
                      onOpenSupport={handleOpenSupportForMsg}
                    />
                  );
                })
              )}

              {/* Live Streaming State */}
              {isSending && (
                <div className="flex items-start gap-2.5">
                  <div className="w-6 shrink-0 pt-0.5">
                    <LogoMark size={24} />
                  </div>
                  <div className="flex-1 min-w-0 space-y-2.5">
                    {streamSteps.length > 0 && (
                      <ToolTimeline steps={streamSteps} isStreaming defaultExpanded />
                    )}

                    {streamingText ? (
                      <div className="text-[14px] text-fg leading-[1.6]" aria-live="polite">
                        <SafeAiMarkdown content={streamingText} onNavigateInternal={navigateInApp} />
                        <span className="inline-block w-1.5 h-4 align-middle ml-0.5 rounded-sm bg-brand animate-pulse" />
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-2 text-[12.5px] text-fg-3 py-1">
                        {/* typing dots until the first words arrive */}
                        <span className="inline-flex items-center gap-1" aria-hidden="true">
                          {[0, 150, 300].map((delay) => (
                            <span
                              key={delay}
                              className="w-1.5 h-1.5 rounded-full bg-brand animate-bounce motion-reduce:animate-none"
                              style={{ animationDelay: `${delay}ms` }}
                            />
                          ))}
                        </span>
                        <span role="status">{streamSteps.length > 0 ? 'Checking…' : 'Typing…'}</span>
                        {thinkingElapsedMs >= 500 && (
                          <span className="font-mono text-[11px] tabular-nums text-fg-4">
                            {(thinkingElapsedMs / 1000).toFixed(1)}s
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {supportNotice && (
                <div className="p-3 rounded-xl bg-success/10 border border-transparent text-[12px] text-success flex items-center justify-between gap-2">
                  <span>{supportNotice}</span>
                  <button
                    type="button"
                    onClick={() => setSupportNotice(null)}
                    aria-label="Dismiss notice"
                    className="text-success hover:text-fg"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-xl bg-danger/10 border border-transparent text-[12.5px] text-danger flex items-center justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="break-words">{errorMsg}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isOutOfCreditsError && (
                      <button
                        type="button"
                        onClick={() => navigateInApp('/dashboard/billing')}
                        className="h-7 px-2.5 rounded-lg bg-surface border border-line text-[11.5px] font-medium text-fg"
                      >
                        Billing →
                      </button>
                    )}
                    {retryPayload && (
                      <button
                        type="button"
                        onClick={() =>
                          handleSendPrompt(retryPayload.message, {
                            confirmMetered: retryPayload.confirmMetered,
                            retryKey: retryPayload.idempotencyKey,
                            explicitAttachmentIds: retryPayload.attachmentIds,
                          })
                        }
                        className="h-7 px-2.5 rounded-lg bg-danger/20 border border-transparent hover:bg-danger/30 text-[11.5px] font-medium text-fg"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div ref={bottomRef} />
            </div>

            <div
              className={`pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 z-20 transition-opacity duration-150 motion-reduce:transition-none ${
                isUserScrolledUp ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <button
                type="button"
                tabIndex={isUserScrolledUp ? 0 : -1}
                onClick={scrollToLatest}
                className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface border border-line shadow-md text-[11.5px] font-medium text-fg hover:border-brand/50 transition-colors"
              >
                <ArrowDown className="w-3.5 h-3.5 text-brand" />
                <span>Jump to latest</span>
              </button>
            </div>
          </div>

          {/* Composer */}
          <Composer
            inputRef={composerInputRef}
            value={input}
            onChange={setInput}
            onSubmit={() => handleSendPrompt()}
            onStop={handleStopStream}
            onPaste={handlePaste}
            onFilesSelected={async (files) => {
              for (const f of files) await uploadSingleFile(f);
            }}
            onRemoveAttachment={(id) =>
              setPendingAttachments((prev) => prev.filter((x) => x.id !== id))
            }
            onToggleVoice={handleToggleVoice}
            onCancelVoice={() => {
              if (mediaRecorderRef.current && isRecording) {
                mediaRecorderRef.current.onstop = null;
                mediaRecorderRef.current.stop();
                setIsRecording(false);
              }
            }}
            onEditLastUserMessage={() => {
              const lastUser = [...messages].reverse().find((m) => m.role === 'user');
              if (lastUser) setInput(lastUser.content);
            }}
            pendingAttachments={pendingAttachments}
            isSending={isSending}
            isUploading={isUploading}
            isRecording={isRecording}
            isTranscribing={isTranscribing}
            creditsAvailable={creditSummary?.available ?? null}
            contextLabel={contextCleared ? null : contextBreadcrumb}
            contextPinned={contextPinned}
            onToggleContextPin={() => setContextPinned((v) => !v)}
            onClearContext={() => setContextCleared(true)}
          />
        </aside>
      </div>

      {sourcesModalList && (
        <SourcesAndArticleModal
          sources={sourcesModalList}
          onClose={() => setSourcesModalList(null)}
          onNavigateRoute={navigateInApp}
          triggerRef={activeSourcesTriggerRef}
        />
      )}

      {supportModalData && (
        <SupportConsentModal
          initialSubject={supportModalData.subject}
          initialRedactedBody={supportModalData.redactedBody}
          autoContext={supportModalData.autoContext}
          onClose={() => setSupportModalData(null)}
          onSubmitted={(ticketNum) => {
            setSupportNotice(`Support ticket #${ticketNum} submitted with redacted excerpt.`);
          }}
        />
      )}
    </>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(drawerContent, document.body);
}
