'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Sparkles,
  X,
  Plus,
  History,
  Send,
  Paperclip,
  BookOpen,
  Copy,
  ThumbsUp,
  ThumbsDown,
  MoreHorizontal,
  Check,
  AlertTriangle,
  ExternalLink,
  Zap,
  ArrowRight,
  Compass,
  Link2,
  CheckCircle2,
  Trash2,
  Mic,
  Square,
  PanelRightClose,
  FileText,
  Image as ImageIcon,
  Cpu,
  RotateCcw,
  ChevronDown,
  UploadCloud,
  LifeBuoy,
} from 'lucide-react';
import { PageContext } from '@/lib/email/ai-ops-agent';
import {
  ScalePodsMicroLoader,
  ScalePodsCheckDraw,
  ScalePodsNeuralPulse,
} from '@/components/email/ui/animations';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { SafeAiMarkdown } from '@/components/email/SafeAiMarkdown';
import {
  SourcesAndArticleModal,
  SupportConsentModal,
  type DrawerSourceItem,
} from '@/components/email/AiDrawerModals';
import { redactSupportTranscript, sanitizeMarkdownHref } from '@/lib/ai/ui/markdown-safety';

interface ScalePodsAiDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onStreamingChange?: (streaming: boolean) => void;
  pageContext: PageContext;
  deepLinkSessionId?: string | null;
  deepLinkMessageId?: string | null;
}

interface PendingAttachment {
  id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  kind: 'image' | 'document' | 'audio';
  storage_path: string;
  signed_url?: string | null;
}

interface MessageRuntimeMeta {
  tier?: 'free_chat' | 'metered_agent';
  usage?: {
    tier: 'free_chat' | 'metered_agent';
    model: string;
    creditsCharged: number;
    creditsRemaining?: number;
    tokens: { input: number; cachedInput: number; output: number; reasoning: number };
    toolSummary: Array<{ name: string; count: number; weight: number }>;
  };
  navActions?: Array<{ route: string; label: string; reason?: string }>;
  upgradeAction?: { label: string; prompt: string; confirmMetered: true } | null;
  lowCreditNotice?: boolean;
  sources?: DrawerSourceItem[];
}

const WIDTH_STORAGE_KEY = 'scalepods_ai_drawer_width';
const DEFAULT_WIDTH = 480;
const MIN_WIDTH = 380;
const MAX_WIDTH = 780;

function DiffPreviewTable({
  rows,
}: {
  rows?: Array<{ field: string; before: string; after: string }>;
}) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return (
    <div className="rounded-lg bg-[#09090B] border border-white/[0.08] overflow-hidden">
      <div className="px-2.5 py-1.5 bg-[#101013] border-b border-white/[0.08] text-[10px] font-medium uppercase tracking-wider text-zinc-400">
        Proposed Diff Preview
      </div>
      <div className="divide-y divide-white/[0.06] text-[11px] font-mono">
        {rows.map((r, idx) => (
          <div key={`${r.field}-${idx}`} className="px-2.5 py-1.5 space-y-0.5 min-w-0">
            <div className="text-zinc-400 truncate">{r.field}</div>
            <div className="flex items-center gap-2 flex-wrap tabular-nums">
              <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-300 line-through break-all">
                {r.before}
              </span>
              <span className="text-zinc-500">-&gt;</span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 break-all">
                {r.after}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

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
  const [messages, setMessages] = useState<any[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);

  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  // Live Credits & Runtime Metadata
  const [creditSummary, setCreditSummary] = useState<{
    available: number;
    balance: number;
    freeUsedToday: number;
    freeDailyLimit: number;
  } | null>(null);
  const [msgMetaById, setMsgMetaById] = useState<Record<string, MessageRuntimeMeta>>({});
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  // SSE Streaming & Live Tool Steps
  const [streamSteps, setStreamSteps] = useState<
    Array<{ id?: string; label: string; status: 'running' | 'done' | 'blocked'; tier?: 'free' | 'metered' }>
  >([]);
  const [streamingText, setStreamingText] = useState('');
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [isStepsExpanded, setIsStepsExpanded] = useState(true);
  const [expandedMsgSteps, setExpandedMsgSteps] = useState<Record<string, boolean>>({});
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [executingMsgId, setExecutingMsgId] = useState<string | null>(null);
  const [sourcesModalList, setSourcesModalList] = useState<DrawerSourceItem[] | null>(null);
  const [supportModalData, setSupportModalData] = useState<{
    subject: string;
    redactedBody: string;
    autoContext: Record<string, any>;
  } | null>(null);
  const [feedbackReasonForMsgId, setFeedbackReasonForMsgId] = useState<string | null>(null);
  const [feedbackReasonText, setFeedbackReasonText] = useState('');
  const [supportNotice, setSupportNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedLinkMsgId, setCopiedLinkMsgId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryPayload, setRetryPayload] = useState<{
    message: string;
    attachmentIds: string[];
    confirmMetered?: boolean;
    idempotencyKey: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const abortControllerRef = useRef<AbortController | null>(null);
  const dragCounterRef = useRef<number>(0);
  const activeSourcesTriggerRef = useRef<HTMLElement | null>(null);
  const lastDeepLinkRef = useRef<string | null>(null);

  const navigateInApp = useCallback(
    (rawRoute: string) => {
      const check = sanitizeMarkdownHref(rawRoute);
      if (!check.safe) return;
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
    if (isOpen) {
      const id = window.setTimeout(() => textareaRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [isOpen]);

  // Restore saved drawer width safely within viewport bounds
  useEffect(() => {
    try {
      const saved = localStorage.getItem(WIDTH_STORAGE_KEY);
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!isNaN(parsed)) {
          const maxCap = typeof window !== 'undefined' ? Math.min(MAX_WIDTH, window.innerWidth - 40) : MAX_WIDTH;
          setDrawerWidth(Math.max(MIN_WIDTH, Math.min(maxCap, parsed)));
        }
      }
    } catch {}
  }, []);

  // Auto-grow composer textarea for long text briefs, capped at 160px, and reset cleanly on clear/send
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!input) {
      el.style.height = '44px';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(160, Math.max(44, el.scrollHeight))}px`;
  }, [input]);

  // Left-edge drag-to-resize mouse handling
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
    if (deepLinkSessionId && lastDeepLinkRef.current !== `${deepLinkSessionId}:${deepLinkMessageId || ''}`) {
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
            // Refresh sidebar session list cleanly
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

  useEffect(() => {
    if (isOpen && !deepLinkMessageId) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isSending, isOpen, deepLinkMessageId]);

  const handleNewChat = () => {
    setActiveSessionId(null);
    setMessages([]);
    setPendingAttachments([]);
    setShowHistory(false);
    setShowHeaderMenu(false);
    setErrorMsg(null);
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

      const res = await fetch('/api/email/ai-agent/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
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

  const handleFileAttach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      await uploadSingleFile(file);
    }
    e.target.value = '';
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageItem = items.find((item) => item.type.startsWith('image/'));
    if (imageItem) {
      const blob = imageItem.getAsFile();
      if (blob) {
        e.preventDefault();
        const pastedFile = new File([blob], `screenshot-${Date.now()}.png`, { type: blob.type || 'image/png' });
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
        const audioBlob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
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

  const handleSendPrompt = async (
    promptText?: string,
    opts?: { confirmMetered?: boolean; retryKey?: string; explicitAttachmentIds?: string[] }
  ) => {
    const text = (promptText ?? input).trim();
    const attachmentsToSend = promptText ? [] : pendingAttachments;
    const attachmentIds =
      opts?.explicitAttachmentIds ?? attachmentsToSend.map((a) => a.id);
    if ((!text && attachmentIds.length === 0) || isSending || isUploading) return;

    const effectiveMsg = text || 'Please analyze the attached file or screenshot.';
    const idempotencyKey =
      opts?.retryKey ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `turn_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);

    setErrorMsg(null);
    setRetryPayload(null);
    if (!promptText) {
      setInput('');
      setPendingAttachments([]);
    }
    setIsSending(true);
    setStreamSteps([]);
    setStreamingText('');
    setIsStepsExpanded(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const tempUserMsg = {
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
        } catch {
          // ignore
        }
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
                const entry = {
                  id: ev.id,
                  label: ev.label,
                  status: (ev.status || 'running') as 'running' | 'done' | 'blocked',
                  tier: ev.tier,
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
                content: `${currentPartial}\n\n*(Stopped)*`,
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
  };

  const handleDecision = async (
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
  };

  useEffect(() => {
    onStreamingChange?.(isSending);
  }, [isSending, onStreamingChange]);

  const handleFeedback = async (
    messageId: string,
    rating: 'up' | 'down',
    reason?: string
  ) => {
    setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, feedback: rating } : m)));
    if (rating === 'down' && reason === undefined) {
      setFeedbackReasonForMsgId(messageId);
      setFeedbackReasonText('');
    } else if (reason !== undefined) {
      setFeedbackReasonForMsgId(null);
      setFeedbackReasonText('');
    }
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
  };

  return (
    <>
      {/* Backdrop + Smooth Width/Opacity Drawer (transform: none at rest so nested modals/popovers never clip) */}
      <div
        aria-hidden={!isOpen}
        className={`fixed inset-0 z-50 flex justify-end transition-opacity duration-200 ease-out ${
          isOpen ? 'opacity-100 pointer-events-auto bg-black/55' : 'opacity-0 pointer-events-none bg-transparent'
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
          onDragOver={(e) => {
            e.preventDefault();
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
            if (dragCounterRef.current === 0) {
              setIsDraggingFile(false);
            }
          }}
          onDrop={async (e) => {
            e.preventDefault();
            dragCounterRef.current = 0;
            setIsDraggingFile(false);
            const files = Array.from(e.dataTransfer.files || []);
            for (const f of files) await uploadSingleFile(f);
          }}
          style={{
            width: isOpen ? `${drawerWidth}px` : '0px',
            maxWidth: '100vw',
          }}
          className={`relative h-full bg-[#111113] border-l border-[#27272A] flex flex-col shadow-2xl overflow-hidden ${
            isResizing ? '' : 'transition-[width,opacity] duration-200 ease-out'
          } ${isOpen ? 'opacity-100' : 'opacity-0 border-l-0'}`}
        >
          {isDraggingFile && (
            <div className="absolute inset-0 z-50 bg-[#09090B]/90 backdrop-blur-sm border-2 border-dashed border-blue-500/70 m-2 rounded-xl flex flex-col items-center justify-center gap-2 pointer-events-none animate-fade-in">
              <div className="w-11 h-11 rounded-full bg-blue-600/15 border border-blue-500/40 flex items-center justify-center text-blue-400">
                <UploadCloud className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-white">Drop image or document to attach</p>
              <p className="text-xs text-zinc-400">PNG, JPG, WEBP, TXT, MD, CSV supported</p>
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
              className={`absolute left-0 top-0 bottom-0 w-2.5 cursor-col-resize z-30 flex items-center justify-center group ${
                isResizing ? 'bg-blue-500/20' : 'hover:bg-blue-500/15'
              }`}
              title="Drag to resize drawer (380px–780px)"
            >
              <div
                className={`w-0.5 h-10 rounded-full transition-colors ${
                  isResizing ? 'bg-blue-400' : 'bg-[#27272A] group-hover:bg-blue-400'
                }`}
              />
            </div>
          )}

          {/* Header */}
          <header className="px-4 py-3 border-b border-[#27272A] flex items-center justify-between bg-[#09090B] shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm font-semibold text-white truncate">ScalePods AI</h2>
                  {creditSummary && (
                    <ScalePodsTooltip content="Basic help & navigation: Free (up to 60/day) · Live workspace tools & vision: metered by tokens + tools">
                      <span
                        data-testid="ai-credit-pill"
                        className="px-2 py-0.5 rounded-full border border-white/[0.08] bg-[#16161A] text-[10px] font-mono text-amber-300 inline-flex items-center gap-1 tabular-nums shrink-0"
                      >
                        <Zap className="w-2.5 h-2.5 text-amber-400" />
                        {creditSummary.available.toFixed(2)} cr
                      </span>
                    </ScalePodsTooltip>
                  )}
                  {activeModel && (
                    <span
                      title={`Active routed model: ${activeModel}`}
                      className={`px-1.5 py-0.5 rounded border text-[9px] font-mono inline-flex items-center gap-1 shrink-0 ${
                        activeModel.includes('claude')
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                          : 'bg-blue-600/10 border-blue-500/30 text-blue-300'
                      }`}
                    >
                      <Cpu className="w-2.5 h-2.5" />
                      {activeModel}
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-zinc-500 font-mono truncate">
                  {pageContext.channel
                    ? pageContext.channel.charAt(0).toUpperCase() + pageContext.channel.slice(1)
                    : 'Workspace'}
                  {pageContext.currentView && pageContext.currentView !== pageContext.channel
                    ? ` · ${pageContext.currentView.charAt(0).toUpperCase() + pageContext.currentView.slice(1)}`
                    : ''}
                  {pageContext.activeCampaignName
                    ? ` · ${pageContext.activeCampaignName}`
                    : pageContext.activeCampaignId
                    ? ' · Campaign Active'
                    : ''}
                  {pageContext.activeCampaignSubTab
                    ? ` · ${pageContext.activeCampaignSubTab.charAt(0).toUpperCase() + pageContext.activeCampaignSubTab.slice(1)}`
                    : ''}
                  {pageContext.activeCampaignSubTab === 'editor' && pageContext.activeStepOrder
                    ? ` · Step ${pageContext.activeStepOrder}`
                    : ''}
                  {pageContext.activeSettingsSection ? ` · ${pageContext.activeSettingsSection}` : ''}
                  {' · Cmd+K'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 relative">
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('scalepods:open-support'))}
                className="px-2 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-blue-500/40 text-[11px] text-zinc-200 inline-flex items-center gap-1"
                title="Open Support / Raise Ticket"
              >
                <LifeBuoy className="w-3.5 h-3.5 text-blue-400" />
                <span className="hidden sm:inline">Support</span>
              </button>
              <Link
                href="/help"
                target="_blank"
                className="px-2 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-zinc-600 text-[11px] text-zinc-300 inline-flex items-center gap-1"
              >
                <BookOpen className="w-3.5 h-3.5 text-blue-400" />
                <span className="hidden sm:inline">Help</span>
              </Link>
              <button
                type="button"
                onClick={handleNewChat}
                className="p-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-zinc-300 hover:text-white"
                title="New Chat"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowHistory(!showHistory)}
                className={`p-1.5 rounded-lg border transition-colors ${
                  showHistory
                    ? 'bg-blue-600/20 border-blue-500/40 text-blue-300'
                    : 'bg-[#18181B] border-[#27272A] text-zinc-300 hover:text-white'
                }`}
                title="Chat History (auto-deleted after 30 days)"
              >
                <History className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowHeaderMenu((prev) => !prev)}
                className="p-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-zinc-300 hover:text-white"
                title="Panel options"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {showHeaderMenu && (
                <div className="absolute right-8 top-10 w-44 rounded-lg border border-[#27272A] bg-[#18181B] shadow-2xl py-1 z-40 text-xs">
                  <button
                    type="button"
                    onClick={handleResetWidth}
                    className="w-full px-3 py-1.5 text-left text-zinc-200 hover:bg-[#27272A] flex items-center gap-2"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-zinc-400" />
                    Reset panel width
                  </button>
                  <button
                    type="button"
                    onClick={handleNewChat}
                    className="w-full px-3 py-1.5 text-left text-zinc-200 hover:bg-[#27272A] flex items-center gap-2"
                  >
                    <Plus className="w-3.5 h-3.5 text-zinc-400" />
                    New chat session
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                className="px-2 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] text-zinc-300 hover:text-white inline-flex items-center gap-1 text-[11px]"
                aria-label="Hide AI drawer"
                title="Hide ScalePods AI sidebar"
              >
                <PanelRightClose className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Hide</span>
              </button>
            </div>
          </header>

          {/* Session History Panel */}
          {showHistory && (
            <div className="border-b border-[#27272A] bg-[#09090B] p-3 max-h-52 overflow-y-auto space-y-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-zinc-400 px-2 pb-1">
                <span>Recent Sessions</span>
                <span className="font-mono text-[10px] text-zinc-500">30-day retention</span>
              </div>
              {sessions.length === 0 ? (
                <div className="text-xs text-zinc-500 px-2 py-2">No previous chats yet.</div>
              ) : (
                sessions.map((s) => (
                  <div
                    key={s.id}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                      s.id === activeSessionId
                        ? 'bg-blue-600/15 text-blue-300 border border-blue-500/30'
                        : 'text-zinc-300 hover:bg-[#18181B]'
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
                      className="text-zinc-500 hover:text-rose-400 ml-2"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Chat Thread */}
          <div
            role="log"
            aria-live="polite"
            aria-label="ScalePods AI conversation"
            className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5"
          >
            {messages.length === 0 ? (
              <div className="py-8 space-y-6">
                <div className="text-center space-y-2">
                  <div className="w-10 h-10 rounded-xl bg-blue-600/15 border border-blue-500/30 text-blue-400 flex items-center justify-center mx-auto">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-white">ScalePods AI Copilot</h3>
                  <p className="text-xs text-zinc-400 max-w-md mx-auto">
                    Calibrated by <code className="text-emerald-300">gemini-decision-1</code> · Dynamic{' '}
                    <code className="text-blue-300">claude-haiku-5-5</code> &amp;{' '}
                    <code className="text-zinc-300">gpt-6-luna</code> routing. Upload UI screenshots, paste long 1–10 email briefs, speak via mic, or ask where any setting lives.
                  </p>
                </div>
                <div className="space-y-2 max-w-md mx-auto">
                  {(() => {
                    const activeDomain =
                      pageContext.activeDomain ||
                      (pageContext.channel === 'leads' ? 'leads' : 'email');
                    if (activeDomain === 'voice') {
                      return [
                        'How do I set up Vapi & Twilio credentials?',
                        'Take me to Credentials',
                        'How do AI Copilot credits work?',
                      ];
                    }
                    if (activeDomain === 'lead_discovery' || activeDomain === 'leads') {
                      return [
                        'How do Apollo, Hunter & PDL credits work?',
                        'Open Lead Discovery',
                        'Check my connected email accounts',
                      ];
                    }
                    return [
                      'Why is my campaign not sending? Run 11-point diagnostics',
                      'Check workspace Email quotas, inboxes, and worker health',
                      'Attach or paste a 5-step email sequence to build a campaign',
                    ];
                  })().map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => handleSendPrompt(starter)}
                      className="w-full text-left px-3.5 py-2.5 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-zinc-500 text-xs text-zinc-200 transition-colors"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg, idx) => {
                const isUser = msg.role === 'user';
                const isLatestAssistant = !isUser && idx === messages.length - 1;
                const runtimeMeta = msgMetaById[msg.id];
                const sources: DrawerSourceItem[] =
                  runtimeMeta?.sources && runtimeMeta.sources.length > 0
                    ? runtimeMeta.sources
                    : Array.isArray(msg.sources)
                    ? msg.sources
                    : [];
                const navActions = runtimeMeta?.navActions || [];
                const upgradeAction = runtimeMeta?.upgradeAction || null;
                const lowCreditNotice = runtimeMeta?.lowCreditNotice === true;
                const followUps = Array.isArray(msg.follow_up_suggestions) ? msg.follow_up_suggestions : [];
                const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
                const stagedCards: any[] =
                  Array.isArray(msg.pending_actions) && msg.pending_actions.length > 0
                    ? msg.pending_actions
                    : msg.pending_action
                    ? [msg.pending_action]
                    : [];
                const cardStatuses: string[] = stagedCards.map((_, cIdx) => {
                  const s = Array.isArray(msg.action_statuses) ? msg.action_statuses[cIdx] : undefined;
                  return s || msg.action_status || 'pending';
                });
                const pendingIndicesCount = cardStatuses.filter((s) => s === 'pending').length;
                const prevUserPrompt =
                  idx > 0 && messages[idx - 1]?.role === 'user' ? String(messages[idx - 1].content || '') : '';

                return (
                  <div
                    key={msg.id}
                    data-ai-message-id={msg.id}
                    className={`space-y-2.5 ${
                      highlightedMsgId === msg.id
                        ? 'rounded-xl p-2 -mx-2 bg-blue-950/20 ring-1 ring-blue-500/50 transition-all'
                        : ''
                    }`}
                  >
                    {isUser ? (
                      <div className="ml-auto max-w-[85%] space-y-2">
                        {attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2 justify-end">
                            {attachments.map((att: any) => (
                              <div
                                key={att.id}
                                className="rounded-lg border border-[#27272A] bg-[#09090B] p-1.5 flex items-center gap-2 text-[11px] text-zinc-300"
                              >
                                {att.kind === 'image' && att.signed_url ? (
                                  <img
                                    src={att.signed_url}
                                    alt={att.file_name}
                                    className="w-16 h-12 object-cover rounded border border-[#27272A]"
                                  />
                                ) : att.kind === 'image' ? (
                                  <ImageIcon className="w-3.5 h-3.5 text-blue-400" />
                                ) : (
                                  <FileText className="w-3.5 h-3.5 text-blue-400" />
                                )}
                                <span className="max-w-[140px] truncate font-mono">{att.file_name}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="rounded-xl bg-[#18181B] border border-[#27272A] px-3.5 py-2.5 text-xs text-white whitespace-pre-wrap">
                          {msg.content}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {Array.isArray(msg.progress_steps) && msg.progress_steps.length > 0 && (
                          <div className="rounded-lg border border-white/[0.08] bg-[#101013] px-3 py-2 text-xs">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedMsgSteps((prev) => ({
                                  ...prev,
                                  [msg.id]: !prev[msg.id],
                                }))
                              }
                              className="w-full flex items-center justify-between text-zinc-300 hover:text-white"
                            >
                              <span className="inline-flex items-center gap-1.5 font-medium">
                                <ScalePodsCheckDraw size={14} withRing className="text-emerald-400" />
                                Finished {msg.progress_steps.length}{' '}
                                {msg.progress_steps.length === 1 ? 'step' : 'steps'}
                              </span>
                              <ChevronDown
                                className={`w-3.5 h-3.5 text-zinc-500 transition-transform duration-200 ${
                                  expandedMsgSteps[msg.id] ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                            {expandedMsgSteps[msg.id] && (
                              <div className="mt-2 pt-2 border-t border-white/[0.06] space-y-1">
                                {msg.progress_steps.map((stepLabel: string, idx: number) => (
                                  <div
                                    key={`${msg.id}-step-${idx}`}
                                    className="flex items-center gap-2 text-[11px] text-zinc-400"
                                  >
                                    <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                                    <span>{stepLabel}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        <SafeAiMarkdown content={msg.content} onNavigateInternal={navigateInApp} />

                        {/* Low-Credit Non-Blocking Fallback Banner */}
                        {lowCreditNotice && (
                          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200">
                            <span>
                              Free Help &amp; Navigation stay active; live workspace tools require AI credits.
                            </span>
                            <button
                              type="button"
                              onClick={() => navigateInApp('/dashboard/billing')}
                              className="px-2 py-0.5 rounded bg-[#16161A] border border-white/[0.08] text-amber-300 hover:text-white whitespace-nowrap shrink-0"
                            >
                              Billing →
                            </button>
                          </div>
                        )}

                        {/* Verified In-App Navigation Chips */}
                        {navActions.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {navActions.map((nav, nIdx) => (
                              <button
                                key={`${msg.id}-nav-${nIdx}`}
                                type="button"
                                onClick={() => navigateInApp(nav.route)}
                                title={nav.reason || nav.route}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#16161A] border border-white/[0.08] hover:border-blue-500/50 text-xs text-zinc-100 transition-colors"
                              >
                                <Compass className="w-3.5 h-3.5 text-blue-400" />
                                <span>{nav.label}</span>
                                <ArrowRight className="w-3 h-3 text-zinc-400" />
                              </button>
                            ))}
                          </div>
                        )}

                        {/* One-Click Upgrade Action from Free Chat -> Metered Live Check */}
                        {upgradeAction && isLatestAssistant && (
                          <div>
                            <button
                              type="button"
                              disabled={isSending}
                              onClick={() =>
                                handleSendPrompt(upgradeAction.prompt, { confirmMetered: true })
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB]/15 border border-blue-500/40 hover:bg-[#2563EB]/25 text-xs font-medium text-blue-200 transition-colors disabled:opacity-50"
                            >
                              <Zap className="w-3.5 h-3.5 text-amber-300" />
                              <span>{upgradeAction.label}</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}

                        {/* Approval / Review Card(s) */}
                        {stagedCards.length > 0 && (
                          <div className="space-y-3">
                            {stagedCards.length > 1 && pendingIndicesCount > 1 && (
                              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#16161A] border border-blue-500/30 text-xs">
                                <span className="text-zinc-200 font-medium">
                                  {pendingIndicesCount} actions staged for approval
                                </span>
                                <button
                                  type="button"
                                  disabled={executingMsgId === msg.id}
                                  onClick={() => handleDecision(msg.id, 'approve', { approveAll: true })}
                                  className="px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-[11px] font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
                                >
                                  {executingMsgId === msg.id ? (
                                    <ScalePodsMicroLoader variant="orbit" size={12} />
                                  ) : (
                                    <Check className="w-3 h-3" />
                                  )}
                                  Approve All ({pendingIndicesCount})
                                </button>
                              </div>
                            )}
                            {stagedCards.map((pa, cardIdx) => {
                              const cardStatus = cardStatuses[cardIdx] || 'pending';
                              return (
                          <div key={`${msg.id}-card-${cardIdx}`} className="rounded-xl border border-blue-500/30 bg-[#141418] p-4 space-y-3">
                            <div className="flex items-center justify-between gap-2 border-b border-[#27272A] pb-2.5">
                              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                                <AlertTriangle className="w-4 h-4 text-amber-400" />
                                <span>
                                  {stagedCards.length > 1 ? `#${cardIdx + 1} · ` : ''}
                                  Approval Required:{' '}
                                  {pa.type === 'create_campaign_from_brief'
                                    ? 'Create Draft Campaign'
                                    : pa.type === 'bulk_pause_accounts'
                                    ? `${pa.action === 'pause' ? 'Pause' : 'Activate'} Email Accounts`
                                    : pa.type === 'update_campaign_steps'
                                    ? `Update Steps (${pa.campaign_name})`
                                    : pa.type === 'manage_subsequences'
                                    ? `Manage Subsequences (${pa.campaign_name})`
                                    : pa.type === 'update_campaign_settings'
                                    ? `Update Settings (${pa.campaign_name})`
                                    : pa.type === 'set_campaign_status'
                                    ? `${pa.status === 'active' ? 'Resume' : 'Pause'} Campaign (${pa.campaign_name})`
                                    : pa.type === 'update_account_settings'
                                    ? `Update Inbox Settings (${pa.emails?.length || 0})`
                                    : pa.type === 'lead_crm_action'
                                    ? `Lead CRM Action (${pa.action.replace(/_/g, ' ')})`
                                    : pa.type === 'manage_reply_agent'
                                    ? `Reply Agent (${pa.operation}: ${pa.name || 'AI Reply Agent'})`
                                    : pa.type === 'move_leads_to_campaign'
                                    ? `Move ${pa.lead_ids?.length || 0} Lead(s) -> ${pa.target_campaign_name}`
                                    : pa.type}
                                </span>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase ${
                                  cardStatus === 'executed'
                                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                    : cardStatus === 'cancelled'
                                    ? 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                }`}
                              >
                                {cardStatus}
                              </span>
                            </div>

                            {pa.type === 'create_campaign_from_brief' && (
                              <div className="space-y-2.5 text-xs">
                                <div className="grid grid-cols-2 gap-2 text-[11px] bg-[#09090B] p-2.5 rounded-lg border border-[#27272A]">
                                  <div>
                                    <span className="text-zinc-500 block">Campaign Name</span>
                                    <span className="text-white font-medium">{pa.name}</span>
                                  </div>
                                  <div>
                                    <span className="text-zinc-500 block">Window &amp; Status</span>
                                    <span className="text-zinc-200 font-mono">
                                      Draft · {pa.timezone} ({pa.send_window_start}-{pa.send_window_end})
                                    </span>
                                  </div>
                                  <div className="col-span-2">
                                    <span className="text-zinc-500 block">Assigned Accounts</span>
                                    <span className="text-zinc-300 font-mono">
                                      {pa.assigned_account_emails?.length > 0
                                        ? pa.assigned_account_emails.join(', ')
                                        : 'None assigned yet (can select in Campaign Settings)'}
                                    </span>
                                  </div>
                                </div>

                                <div className="max-h-48 overflow-y-auto space-y-2">
                                  {pa.steps?.map((st: any) => (
                                    <div
                                      key={st.step_order}
                                      className="p-2.5 rounded-lg bg-[#09090B] border border-[#27272A] space-y-1 text-[11px]"
                                    >
                                      <div className="flex items-center justify-between text-zinc-400 font-mono">
                                        <span className="text-blue-400 font-semibold">Step {st.step_order}</span>
                                        <span>
                                          Wait +{st.delay_days || 0}d {st.delay_hours || 0}h {st.delay_minutes || 0}m ·{' '}
                                          {st.variants?.length || 1} variant(s)
                                        </span>
                                      </div>
                                      <div className="text-white font-medium truncate">
                                        Subject: {st.variants?.[0]?.subject || '(Same Thread)'}
                                      </div>
                                      <div className="text-zinc-400 line-clamp-2">{st.variants?.[0]?.body}</div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {pa.type === 'update_campaign_steps' && (
                              <div className="space-y-2 text-xs">
                                <div className="text-[11px] text-zinc-400 font-mono bg-[#09090B] px-2.5 py-1.5 rounded-lg border border-[#27272A]">
                                  Mode: <span className="text-white uppercase">{pa.mode}</span> · {pa.steps?.length || 0} step(s)
                                  {pa.timezone ? ` · TZ ${pa.timezone}` : ''}
                                  {pa.status ? ` · Status -> ${pa.status}` : ''}
                                </div>
                                <div className="max-h-48 overflow-y-auto space-y-2">
                                  {pa.steps?.map((st: any, idx: number) => (
                                    <div
                                      key={idx}
                                      className="p-2.5 rounded-lg bg-[#09090B] border border-[#27272A] space-y-1 text-[11px]"
                                    >
                                      <div className="flex items-center justify-between text-zinc-400 font-mono">
                                        <span className="text-blue-400 font-semibold">Step {st.step_order}</span>
                                        <span>{st.schedule_mode || 'relative'} · {st.variants?.length || 1} variant(s)</span>
                                      </div>
                                      <div className="text-white font-medium truncate">
                                        Subject: {st.variants?.[0]?.subject || '(Same Thread)'}
                                      </div>
                                      <div className="text-zinc-400 line-clamp-2">{st.variants?.[0]?.body}</div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {pa.type === 'manage_subsequences' && (
                              <div className="space-y-2 text-xs">
                                <div className="text-[11px] text-zinc-400 font-mono bg-[#09090B] px-2.5 py-1.5 rounded-lg border border-[#27272A]">
                                  Campaign: <span className="text-white">{pa.campaign_name}</span> ·{' '}
                                  <span className="text-amber-300">{pa.operations?.length || 0} operation(s)</span>
                                </div>
                                <div className="max-h-52 overflow-y-auto space-y-2">
                                  {(pa.operations || []).map((op: any, idx: number) => (
                                    <div
                                      key={idx}
                                      className="p-2.5 rounded-lg bg-[#09090B] border border-[#27272A] space-y-1 text-[11px]"
                                    >
                                      <div className="flex items-center justify-between gap-2 font-mono">
                                        <span className="text-amber-300 font-semibold uppercase">
                                          {op.operation} · {op.name || op.subsequence_id}
                                        </span>
                                        <span className="text-zinc-400">
                                          {op.trigger_type || 'crm_status'}
                                          {op.trigger_crm_statuses?.length ? ` (${op.trigger_crm_statuses.join(', ')})` : ''}
                                          {op.trigger_keywords?.length ? ` (${op.trigger_keywords.join(', ')})` : ''}
                                        </span>
                                      </div>
                                      {(op.subject || op.body) && (
                                        <div className="text-zinc-300 line-clamp-2">
                                          {op.subject ? `Subj: ${op.subject} — ` : ''}
                                          {op.body}
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {pa.type === 'update_campaign_settings' && (
                              <div className="p-2.5 rounded-lg bg-[#09090B] border border-[#27272A] text-[11px] font-mono text-zinc-300 space-y-1">
                                {Object.entries(pa.settings || {}).map(([k, v]) => (
                                  <div key={k} className="flex justify-between gap-2">
                                    <span className="text-zinc-500">{k}</span>
                                    <span className="text-white truncate">{Array.isArray(v) ? v.join(', ') : String(v)}</span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {pa.type === 'set_campaign_status' && (
                              <div className="p-2.5 rounded-lg bg-[#09090B] border border-[#27272A] text-xs text-zinc-300">
                                Transition <strong className="text-white">{pa.campaign_name}</strong> to{' '}
                                <span className="font-mono uppercase text-blue-300">{pa.status}</span>
                              </div>
                            )}

                            {pa.type === 'update_account_settings' && (
                              <div className="p-2.5 rounded-lg bg-[#09090B] border border-[#27272A] text-[11px] text-zinc-300 space-y-1 font-mono">
                                <div>Inboxes: <span className="text-white">{(pa.emails || []).join(', ')}</span></div>
                                {pa.daily_send_limit !== undefined && <div>daily_send_limit: {pa.daily_send_limit}</div>}
                                {pa.slow_ramp_enabled !== undefined && <div>slow_ramp_enabled: {String(pa.slow_ramp_enabled)}</div>}
                                {pa.is_active !== undefined && <div>is_active: {String(pa.is_active)}</div>}
                              </div>
                            )}

                            {pa.type === 'lead_crm_action' && (
                              <div className="p-2.5 rounded-lg bg-[#09090B] border border-[#27272A] text-[11px] text-zinc-300 space-y-1 font-mono">
                                <div>Action: <span className="text-amber-300">{pa.action}</span>{pa.crm_status ? ` -> ${pa.crm_status}` : ''}</div>
                                {pa.lead_emails?.length > 0 && <div>Leads: {pa.lead_emails.join(', ')}</div>}
                                {pa.blocklist_entries?.length > 0 && (
                                  <div>Blocklist: {pa.blocklist_entries.map((b: any) => b.value).join(', ')}</div>
                                )}
                              </div>
                            )}

                            {pa.type === 'manage_reply_agent' && (
                              <div className="p-2.5 rounded-lg bg-[#09090B] border border-[#27272A] text-[11px] text-zinc-300 space-y-1 font-mono">
                                <div>Agent: <span className="text-white">{pa.name}</span> ({pa.mode})</div>
                                <div>Skip OOO: {String(pa.skip_ooo)} · Skip Auto-Replies: {String(pa.skip_auto_replies)}</div>
                                {pa.calendar_link && <div className="truncate">Calendar: {pa.calendar_link}</div>}
                              </div>
                            )}

                            {Array.isArray(pa.diff_preview) && pa.diff_preview.length > 0 && (
                              <DiffPreviewTable rows={pa.diff_preview} />
                            )}

                            {pa.type === 'move_leads_to_campaign' && (
                              <div className="p-2.5 rounded-lg bg-[#09090B] border border-white/[0.08] text-[11px] font-mono text-zinc-300 space-y-1">
                                <div>
                                  Target: <span className="text-white">{pa.target_campaign_name}</span>
                                </div>
                                {pa.source_campaign_name && (
                                  <div>From: {pa.source_campaign_name}</div>
                                )}
                                {Array.isArray(pa.lead_emails) && pa.lead_emails.length > 0 && (
                                  <div className="truncate text-zinc-400">
                                    Leads ({pa.lead_ids?.length || pa.lead_emails.length}): {pa.lead_emails.join(', ')}
                                  </div>
                                )}
                              </div>
                            )}

                            {pa.type === 'bulk_pause_accounts' && (
                              <div className="space-y-1.5 text-xs">
                                <div className="text-zinc-300">
                                  Affected Inboxes (<strong>{pa.emails?.length || 0}</strong>):{' '}
                                  <span className="font-mono text-white">{(pa.emails || []).join(', ')}</span>
                                </div>
                                {pa.consequence_note && (
                                  <p className="text-[11px] text-amber-300">{pa.consequence_note}</p>
                                )}
                              </div>
                            )}

                            {cardStatus === 'pending' && (
                              <div className="flex items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={executingMsgId === msg.id}
                                  onClick={() => handleDecision(msg.id, 'approve', { actionIndex: cardIdx })}
                                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-50"
                                >
                                  {executingMsgId === msg.id ? (
                                    <ScalePodsMicroLoader variant="orbit" size={14} />
                                  ) : (
                                    <Check className="w-3.5 h-3.5" />
                                  )}
                                  {pa.type === 'create_campaign_from_brief'
                                    ? 'Approve & Create Campaign'
                                    : 'Apply Change'}
                                </button>
                                <button
                                  type="button"
                                  disabled={executingMsgId === msg.id}
                                  onClick={() => handleDecision(msg.id, 'cancel', { actionIndex: cardIdx })}
                                  className="px-3 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-zinc-600 text-xs text-zinc-300"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}

                            {cardIdx === stagedCards.length - 1 && msg.execution_summary && (
                              <div className="flex items-center gap-1.5 text-xs text-emerald-400 pt-1">
                                <ScalePodsCheckDraw size={14} withRing className="text-emerald-400" />
                                <span>{msg.execution_summary}</span>
                              </div>
                            )}
                          </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Action Bar: Sources, Copy, Feedback, Overflow (...) & Model Badge */}
                        <div className="flex items-center justify-between gap-2 pt-1 relative">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                activeSourcesTriggerRef.current = e.currentTarget;
                                setSourcesModalList(sources);
                              }}
                              className="px-2.5 py-1 rounded-full bg-[#16161A] border border-white/[0.08] hover:border-zinc-500 text-[11px] text-zinc-200 inline-flex items-center gap-1.5"
                            >
                              <BookOpen className="w-3 h-3 text-blue-400" />
                              <span className="tabular-nums">
                                Sources{sources.length > 0 ? ` (${sources.length})` : ''}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(msg.content || '');
                                setCopiedId(msg.id);
                                setTimeout(() => setCopiedId(null), 1500);
                              }}
                              className="p-1.5 rounded text-zinc-500 hover:text-zinc-200"
                              aria-label="Copy reply"
                              title="Copy reply"
                            >
                              {copiedId === msg.id ? (
                                <ScalePodsCheckDraw size={14} className="text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => handleFeedback(msg.id, 'up')}
                              aria-label="Mark reply helpful"
                              aria-pressed={msg.feedback === 'up'}
                              className={`p-1.5 rounded ${
                                msg.feedback === 'up' ? 'text-emerald-400' : 'text-zinc-500 hover:text-zinc-200'
                              }`}
                              title="Helpful"
                            >
                              <ThumbsUp className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleFeedback(msg.id, 'down')}
                              aria-label="Mark reply needs improvement"
                              aria-pressed={msg.feedback === 'down'}
                              className={`p-1.5 rounded ${
                                msg.feedback === 'down' ? 'text-rose-400' : 'text-zinc-500 hover:text-zinc-200'
                              }`}
                              title="Needs improvement"
                            >
                              <ThumbsDown className="w-3.5 h-3.5" />
                            </button>

                            <div className="relative">
                              <button
                                type="button"
                                aria-haspopup="menu"
                                aria-expanded={openMenuId === msg.id}
                                onClick={() => setOpenMenuId(openMenuId === msg.id ? null : msg.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') setOpenMenuId(null);
                                }}
                                aria-label="More message actions"
                                className="p-1.5 rounded text-zinc-500 hover:text-zinc-200"
                              >
                                <MoreHorizontal className="w-3.5 h-3.5" />
                              </button>
                              {openMenuId === msg.id && (
                                <div
                                  role="menu"
                                  aria-label="Message actions"
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      e.stopPropagation();
                                      setOpenMenuId(null);
                                    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                                      e.preventDefault();
                                      const items = Array.from(
                                        e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')
                                      );
                                      const curIdx = items.indexOf(document.activeElement as HTMLElement);
                                      const nextIdx =
                                        e.key === 'ArrowDown'
                                          ? (curIdx + 1) % items.length
                                          : (curIdx - 1 + items.length) % items.length;
                                      items[nextIdx]?.focus();
                                    }
                                  }}
                                  className="absolute left-0 bottom-8 w-56 rounded-lg border border-white/[0.08] bg-[#16161A] shadow-2xl py-1 z-30 text-xs"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      const origin =
                                        typeof window !== 'undefined' ? window.location.origin : '';
                                      const currentPath =
                                        (typeof window !== 'undefined' && window.location.pathname) ||
                                        pageContext.currentPath ||
                                        pageContext.pathname ||
                                        '/dashboard/email';
                                      const deepUrl = activeSessionId
                                        ? `${origin}${currentPath}?aiSession=${encodeURIComponent(
                                            activeSessionId
                                          )}&aiMsg=${encodeURIComponent(msg.id)}`
                                        : `${origin}${currentPath}`;
                                      navigator.clipboard?.writeText(deepUrl).catch(() => {});
                                      setCopiedLinkMsgId(msg.id);
                                      window.setTimeout(() => setCopiedLinkMsgId(null), 1500);
                                      setOpenMenuId(null);
                                    }}
                                    className="w-full px-3 py-2 text-left text-zinc-200 hover:bg-white/[0.06] flex items-center gap-2 focus:outline-none focus:bg-white/[0.06]"
                                  >
                                    <Link2 className="w-3.5 h-3.5 text-blue-400" />
                                    <span>
                                      {copiedLinkMsgId === msg.id ? 'Copied message link!' : 'Copy message link'}
                                    </span>
                                  </button>

                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      const rawTranscript = [
                                        prevUserPrompt ? `User Question:\n${prevUserPrompt}\n` : '',
                                        `ScalePods AI Reply:\n${msg.content || ''}`,
                                      ]
                                        .filter(Boolean)
                                        .join('\n');
                                      setSupportModalData({
                                        subject: `ScalePods AI Excerpt (${pageContext.currentView || 'email'})`,
                                        redactedBody: redactSupportTranscript(rawTranscript),
                                        autoContext: {
                                          channel: pageContext.channel || 'email',
                                          currentView: pageContext.currentView || null,
                                          activeCampaignId: pageContext.activeCampaignId || null,
                                          sessionId: activeSessionId || null,
                                          messageId: msg.id,
                                          redacted: true,
                                        },
                                      });
                                      setOpenMenuId(null);
                                    }}
                                    className="w-full px-3 py-2 text-left text-zinc-200 hover:bg-white/[0.06] flex items-center gap-2 focus:outline-none focus:bg-white/[0.06]"
                                  >
                                    <LifeBuoy className="w-3.5 h-3.5 text-blue-400" />
                                    <span>Send to support</span>
                                  </button>

                                  <div className="my-1 border-t border-white/[0.06]" />
                                  <div className="px-3 py-1.5 space-y-0.5">
                                    <div className="flex items-center justify-between text-[11px]">
                                      <span className="text-zinc-400">Credits used</span>
                                      {runtimeMeta?.tier === 'free_chat' ||
                                      (runtimeMeta?.usage && runtimeMeta.usage.creditsCharged === 0) ? (
                                        <span className="font-mono font-semibold text-emerald-400">
                                          Free (0 cr)
                                        </span>
                                      ) : runtimeMeta?.usage ? (
                                        <span className="font-mono font-semibold text-amber-300 tabular-nums">
                                          {runtimeMeta.usage.creditsCharged.toFixed(2)} credits
                                        </span>
                                      ) : (
                                        <span className="font-mono text-zinc-400 tabular-nums">
                                          {Number(msg.tokens_used?.total || 0)} tok
                                        </span>
                                      )}
                                    </div>
                                    {runtimeMeta?.usage && (
                                      <div className="text-[10px] font-mono text-zinc-500 tabular-nums">
                                        {runtimeMeta.usage.tokens.input + runtimeMeta.usage.tokens.output} tokens +{' '}
                                        {runtimeMeta.usage.toolSummary.reduce((a, b) => a + b.count, 0)} tools
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>

                          {msg.model_used && (
                            <span
                              title={`Dynamic model routed for this response: ${msg.model_used}`}
                              className={`px-2 py-0.5 rounded-full border text-[10px] font-mono inline-flex items-center gap-1 ${
                                String(msg.model_used).includes('claude')
                                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                  : msg.model_used === 'gpt-4o' || msg.model_used === 'gpt-6-luna'
                                  ? 'bg-blue-600/10 border-blue-500/30 text-blue-300'
                                  : 'bg-[#18181B] border-[#27272A] text-zinc-400'
                              }`}
                            >
                              <Cpu className="w-2.5 h-2.5" />
                              {msg.model_used}
                            </span>
                          )}
                        </div>

                        {/* Compact optional reason box after Thumbs Down */}
                        {feedbackReasonForMsgId === msg.id && (
                          <div className="flex items-center gap-1.5 pt-1">
                            <input
                              type="text"
                              value={feedbackReasonText}
                              onChange={(e) => setFeedbackReasonText(e.target.value)}
                              placeholder="Optional: what missed the mark?"
                              maxLength={500}
                              className="flex-1 px-2.5 py-1 rounded-lg bg-[#09090B] border border-white/[0.08] text-[11px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                handleFeedback(msg.id, 'down', feedbackReasonText || 'needs_improvement')
                              }
                              className="px-2.5 py-1 rounded-lg bg-[#2563EB] hover:bg-blue-500 text-[11px] text-white font-medium"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setFeedbackReasonForMsgId(null)}
                              className="px-2 py-1 rounded-lg text-[11px] text-zinc-400 hover:text-white"
                            >
                              Skip
                            </button>
                          </div>
                        )}

                        {/* Suggested Next Steps Stack */}
                        {isLatestAssistant && followUps.length > 0 && (
                          <div className="space-y-1.5 pt-2">
                            <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                              Suggested next steps
                            </div>
                            {followUps.map((promptStr: string, fIdx: number) => (
                              <button
                                key={fIdx}
                                type="button"
                                onClick={() => handleSendPrompt(promptStr)}
                                className="w-full text-left px-3 py-2 rounded-lg bg-[#101013] border border-white/[0.08] hover:border-blue-500/40 hover:bg-[#16161A] text-xs text-zinc-200 hover:text-white transition-colors flex items-center justify-between gap-2 group"
                              >
                                <span className="min-w-0 truncate">{promptStr}</span>
                                <ArrowRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-blue-400 shrink-0 transition-transform group-hover:translate-x-0.5" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {isSending && (
              <div className="space-y-2.5">
                {streamSteps.length > 0 && (
                  <div className="rounded-lg border border-white/[0.08] bg-[#101013] px-3 py-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setIsStepsExpanded((prev) => !prev)}
                      className="w-full flex items-center justify-between text-zinc-300 hover:text-white"
                    >
                      <span className="inline-flex items-center gap-2 font-medium">
                        {streamSteps.some((s) => s.status === 'running') ? (
                          <ScalePodsMicroLoader variant="pulse" size={16} className="text-blue-400" />
                        ) : (
                          <ScalePodsCheckDraw size={14} withRing className="text-emerald-400" />
                        )}
                        {streamSteps.some((s) => s.status === 'running')
                          ? 'Working...'
                          : `Finished ${streamSteps.length} ${streamSteps.length === 1 ? 'step' : 'steps'}`}
                      </span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-zinc-500 transition-transform duration-200 ${
                          isStepsExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isStepsExpanded && (
                      <div className="mt-2 pt-2 border-t border-white/[0.06] space-y-1">
                        {streamSteps.map((s, idx) => (
                          <div key={`live-step-${idx}`} className="flex items-center gap-2 text-[11px] text-zinc-300">
                            {s.status === 'running' ? (
                              <ScalePodsMicroLoader variant="orbit" size={14} className="text-blue-400 shrink-0" />
                            ) : s.status === 'blocked' ? (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            ) : (
                              <ScalePodsCheckDraw size={12} className="text-emerald-400 shrink-0" />
                            )}
                            <span>{s.label}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {streamingText ? (
                  <div className="text-xs text-zinc-200 leading-relaxed">
                    <SafeAiMarkdown content={streamingText} onNavigateInternal={navigateInApp} />
                    <span className="inline-block w-1.5 h-3.5 align-middle ml-0.5 rounded-[1px] bg-blue-400 sp-caret-blink" />
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5 text-xs text-zinc-400">
                    <ScalePodsNeuralPulse size={26} className="text-blue-400" />
                    <span>Thinking...</span>
                  </div>
                )}
              </div>
            )}

            {supportNotice && (
              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center justify-between gap-2">
                <span>{supportNotice}</span>
                <button
                  type="button"
                  onClick={() => setSupportNotice(null)}
                  className="text-emerald-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
                <span>{errorMsg}</span>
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
                    className="px-2.5 py-1 rounded bg-rose-600/25 border border-rose-500/40 hover:bg-rose-600/40 text-[11px] font-medium text-white shrink-0"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendPrompt();
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={async (e) => {
              e.preventDefault();
              const files = Array.from(e.dataTransfer.files || []);
              for (const f of files) await uploadSingleFile(f);
            }}
            className="p-3.5 border-t border-[#27272A] bg-[#09090B] space-y-2 shrink-0"
          >
            {/* Staged Attachment Preview Chips */}
            {(pendingAttachments.length > 0 || isUploading) && (
              <div className="flex flex-wrap gap-2 pb-1">
                {pendingAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center gap-2 px-2 py-1 rounded-lg bg-[#18181B] border border-[#27272A] text-[11px] text-zinc-200"
                  >
                    {att.kind === 'image' && att.signed_url ? (
                      <img src={att.signed_url} alt={att.file_name} className="w-6 h-6 rounded object-cover" />
                    ) : att.kind === 'image' ? (
                      <ImageIcon className="w-3.5 h-3.5 text-blue-400" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-blue-400" />
                    )}
                    <span className="max-w-[140px] truncate font-mono">{att.file_name}</span>
                    <button
                      type="button"
                      onClick={() => setPendingAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
                {isUploading && (
                  <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#18181B] border border-blue-500/30 text-[11px] text-blue-300 skeleton-shimmer">
                    <ScalePodsMicroLoader variant="orbit" size={14} className="text-blue-400" />
                    Uploading...
                  </div>
                )}
              </div>
            )}

            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendPrompt();
                }
              }}
              placeholder="Ask ScalePods AI, drop/paste screenshots, or paste a long campaign sequence..."
              className="w-full min-h-[44px] max-h-[160px] px-3 py-2.5 rounded-lg bg-[#18181B] border border-[#27272A] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 resize-none overflow-y-auto"
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp,.txt,.md,.csv,.json,audio/webm,audio/mpeg,audio/wav,audio/mp4"
                  onChange={handleFileAttach}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2.5 py-1.5 rounded-lg bg-[#18181B] border border-[#27272A] hover:border-zinc-600 text-[11px] text-zinc-300 inline-flex items-center gap-1.5"
                  title="Attach screenshot image (PNG/JPG/WEBP), brief (.txt/.md/.csv), or audio note"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>Attach File / Image</span>
                </button>

                <button
                  type="button"
                  disabled={isTranscribing}
                  onClick={handleToggleVoice}
                  className={`p-1.5 rounded-lg border transition-colors ${
                    isRecording
                      ? 'bg-rose-600/20 border-rose-500 text-rose-300 animate-pulse'
                      : 'bg-[#18181B] border-[#27272A] hover:border-zinc-600 text-zinc-300 hover:text-white'
                  }`}
                  title={
                    isTranscribing
                      ? 'Transcribing voice note...'
                      : isRecording
                      ? 'Stop voice recording'
                      : 'Record voice prompt (OpenAI Whisper)'
                  }
                  aria-label="Voice input"
                >
                  {isTranscribing ? (
                    <ScalePodsMicroLoader variant="tick" size={14} className="text-blue-400" />
                  ) : isRecording ? (
                    <Square className="w-3.5 h-3.5 fill-rose-400" />
                  ) : (
                    <Mic className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                {isSending && (
                  <button
                    type="button"
                    onClick={handleStopStream}
                    className="px-3 py-1.5 rounded-lg bg-rose-600/15 border border-rose-500/40 hover:bg-rose-600/25 text-xs font-medium text-rose-300 inline-flex items-center gap-1.5"
                    title="Stop generating response"
                  >
                    <Square className="w-3 h-3 fill-rose-400" />
                    Stop generating
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isSending || isUploading || (!input.trim() && pendingAttachments.length === 0)}
                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send
                </button>
              </div>
            </div>
          </form>
        </aside>
      </div>

      {/* Focus-Trapped Sources & Help Article Reader Modal */}
      {sourcesModalList && (
        <SourcesAndArticleModal
          sources={sourcesModalList}
          onClose={() => setSourcesModalList(null)}
          onNavigateRoute={navigateInApp}
          triggerRef={activeSourcesTriggerRef}
        />
      )}

      {/* Focus-Trapped Redacted Support Consent Modal */}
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
}
