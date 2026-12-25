'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AtSign,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mail,
  Mic,
  Paperclip,
  Pin,
  Search,
  Send,
  Slash,
  Square,
  X,
} from 'lucide-react';
import type { PendingAttachment } from './types';
import { CreditCoin } from '@/components/platform/credit-coin';

export interface ComposerAttachmentItem extends PendingAttachment {
  status?: 'uploading' | 'done' | 'error';
  error?: string;
}

export interface MentionSuggestion {
  kind: 'campaign' | 'inbox' | 'lead';
  label: string;
  value: string;
}

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop?: () => void;
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  onFilesSelected: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
  onToggleVoice?: () => void;
  onCancelVoice?: () => void;
  onEditLastUserMessage?: () => void;
  pendingAttachments: ComposerAttachmentItem[];
  isSending: boolean;
  isUploading: boolean;
  isRecording?: boolean;
  isTranscribing?: boolean;
  creditsAvailable?: number | null;
  contextLabel?: string | null;
  contextPinned?: boolean;
  onToggleContextPin?: () => void;
  onClearContext?: () => void;
  mentionOptions?: MentionSuggestion[];
  inputRef?: React.RefObject<HTMLTextAreaElement>;
  placeholder?: string;
}

const SLASH_COMMANDS = [
  {
    cmd: '/diagnostics',
    label: 'Run 11-point delivery diagnostics',
    prompt: 'Why is my campaign not sending? Run 11-point diagnostics',
    icon: Activity,
  },
  {
    cmd: '/inboxes',
    label: 'Check connected email accounts',
    prompt: 'Check my connected email accounts and warmup limits',
    icon: Mail,
  },
  {
    cmd: '/draft-campaign',
    label: 'Draft a multi-step campaign',
    prompt: 'Create a 3-step SaaS outreach draft campaign for ',
    icon: Send,
  },
  {
    cmd: '/discover',
    label: 'Open Lead Discovery',
    prompt: 'Open Lead Discovery',
    icon: Search,
  },
];

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  onPaste,
  onFilesSelected,
  onRemoveAttachment,
  onToggleVoice,
  onCancelVoice,
  onEditLastUserMessage,
  pendingAttachments,
  isSending,
  isUploading,
  isRecording = false,
  isTranscribing = false,
  creditsAvailable = null,
  contextLabel = null,
  contextPinned = false,
  onToggleContextPin,
  onClearContext,
  mentionOptions = [],
  inputRef,
  placeholder = 'Ask ScalePods AI…',
}: ComposerProps) {
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = inputRef || internalRef;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [recordingSec, setRecordingSec] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [mentionDismissed, setMentionDismissed] = useState(false);

  // Auto-grow compact 1-line textarea up to ~7 lines (168px), then scroll
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const syncHeight = () => {
      if (!value) {
        el.style.height = '36px';
        return;
      }
      el.style.height = '36px';
      el.style.height = `${Math.min(Math.max(el.scrollHeight, 36), 168)}px`;
    };
    syncHeight();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncHeight());
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, textareaRef]);

  useEffect(() => {
    if (!isRecording) {
      setRecordingSec(0);
      return;
    }
    const timer = setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [isRecording]);

  useEffect(() => {
    if (!value.startsWith('/')) setSlashDismissed(false);
    if (!/(^|\s)@[a-zA-Z0-9._-]*$/.test(value)) setMentionDismissed(false);
  }, [value]);

  const showSlashMenu =
    !slashDismissed && value.startsWith('/') && !value.includes(' ') && value.length <= 20;
  const mentionMatch = !mentionDismissed ? value.match(/(?:^|\s)@([a-zA-Z0-9._-]*)$/) : null;
  const showMentionMenu = Boolean(mentionMatch);

  const defaultMentions: MentionSuggestion[] =
    mentionOptions.length > 0
      ? mentionOptions
      : [
          { kind: 'campaign', label: 'Current Campaign', value: '@campaign ' },
          { kind: 'inbox', label: 'Connected Inboxes', value: '@inbox ' },
          { kind: 'lead', label: 'Master Leads', value: '@lead ' },
        ];

  const filteredSlash = SLASH_COMMANDS.filter((c) =>
    c.cmd.startsWith(value.toLowerCase())
  );
  const filteredMentions = defaultMentions.filter((m) =>
    !mentionMatch?.[1]
      ? true
      : m.label.toLowerCase().includes(mentionMatch[1].toLowerCase()) ||
        m.kind.toLowerCase().includes(mentionMatch[1].toLowerCase())
  );

  const canSend =
    !isSending && !isUploading && (value.trim().length > 0 || pendingAttachments.length > 0);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSubmit();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length > 0) onFilesSelected(files);
      }}
      className="relative px-3.5 pt-2 pb-3 border-t border-line bg-canvas shrink-0 space-y-1.5"
    >
      {/* Slash Command Popover */}
      {showSlashMenu && filteredSlash.length > 0 && (
        <div
          role="listbox"
          aria-label="Quick actions"
          className="absolute left-3.5 right-3.5 bottom-full mb-1.5 rounded-xl border border-line bg-surface shadow-xl p-1.5 z-40 space-y-0.5"
        >
          <div className="px-2 py-1 text-[10.5px] font-medium uppercase tracking-wider text-fg-4 flex items-center gap-1.5">
            <Slash className="w-3 h-3" />
            <span>Actions</span>
          </div>
          {filteredSlash.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.cmd}
                type="button"
                onClick={() => {
                  onChange(item.prompt);
                  setSlashDismissed(true);
                  textareaRef.current?.focus();
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-surface-2 flex items-center justify-between gap-2 text-[12px]"
              >
                <span className="inline-flex items-center gap-2 min-w-0 text-fg">
                  <Icon className="w-3.5 h-3.5 text-brand shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="font-mono text-[11px] text-fg-3 shrink-0">{item.cmd}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* @ Mention Popover */}
      {showMentionMenu && filteredMentions.length > 0 && (
        <div
          role="listbox"
          aria-label="Mention workspace entity"
          className="absolute left-3.5 right-3.5 bottom-full mb-1.5 rounded-xl border border-line bg-surface shadow-xl p-1.5 z-40 space-y-0.5"
        >
          <div className="px-2 py-1 text-[10.5px] font-medium uppercase tracking-wider text-fg-4 flex items-center gap-1.5">
            <AtSign className="w-3 h-3" />
            <span>Mention</span>
          </div>
          {filteredMentions.map((m, idx) => (
            <button
              key={`${m.kind}-${idx}`}
              type="button"
              onClick={() => {
                const next = value.replace(/@[a-zA-Z0-9._-]*$/, m.value);
                onChange(next);
                setMentionDismissed(true);
                textareaRef.current?.focus();
              }}
              className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-surface-2 flex items-center justify-between gap-2 text-[12px]"
            >
              <span className="text-fg truncate">{m.label}</span>
              <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-line text-[10.5px] font-mono text-fg-3 capitalize">
                {m.kind}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Context Chip */}
      {contextLabel && (
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="inline-flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={onToggleContextPin}
              title={contextPinned ? 'Context pinned (click to unpin)' : 'Click to pin page context'}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] transition-colors truncate ${
                contextPinned
                  ? 'bg-brand/10 border-brand/35 text-brand'
                  : 'bg-surface-2 border-line text-fg-3 hover:text-fg'
              }`}
            >
              <Pin className="w-2.5 h-2.5 shrink-0" />
              <span className="truncate">{contextLabel}</span>
            </button>
            {onClearContext && (
              <button
                type="button"
                onClick={onClearContext}
                aria-label="Clear page context"
                title="Clear context"
                className="p-0.5 rounded text-fg-4 hover:text-fg transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          {typeof creditsAvailable === 'number' && creditsAvailable < 10 && (
            <span className="text-[11px] text-warning tabular-nums shrink-0">
              <CreditCoin size={12} className="mr-1" />
              {creditsAvailable.toFixed(2)} cr left
            </span>
          )}
        </div>
      )}

      {/* Main Compact Composer Container: [attach] [input...] [mic] [send/stop] */}
      <div className="rounded-xl border border-line bg-surface-2 focus-within:border-brand/70 focus-within:ring-2 focus-within:ring-brand/15 transition-all">
        {/* Horizontal Attachment Row */}
        {(pendingAttachments.length > 0 || isUploading) && (
          <div className="px-2.5 pt-2 pb-1 flex items-center gap-2 overflow-x-auto">
            {pendingAttachments.map((att) => (
              <div
                key={att.id}
                title={att.file_name}
                className={`shrink-0 flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-lg border text-[11.5px] ${
                  att.status === 'error'
                    ? 'bg-danger/10 border-danger/30 text-danger'
                    : 'bg-surface border-line text-fg'
                }`}
              >
                {att.status === 'uploading' ? (
                  <Loader2 className="w-3.5 h-3.5 text-brand animate-spin shrink-0" />
                ) : att.status === 'error' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-danger shrink-0" />
                ) : att.kind === 'image' && att.signed_url ? (
                  <img
                    src={att.signed_url}
                    alt={att.file_name}
                    className="w-5 h-5 rounded object-cover shrink-0"
                  />
                ) : att.kind === 'image' ? (
                  <ImageIcon className="w-3.5 h-3.5 text-brand shrink-0" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-brand shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="max-w-[120px] truncate font-mono leading-tight">
                    {att.file_name}
                  </div>
                  {(att.file_size > 0 || att.error) && (
                    <div className="text-[10px] text-fg-3 tabular-nums leading-tight">
                      {att.error || formatBytes(att.file_size)}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  aria-label={`Remove ${att.file_name}`}
                  className="text-fg-3 hover:text-danger transition-colors shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
            {isUploading && !pendingAttachments.some((a) => a.status === 'uploading') && (
              <div className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface border border-brand/30 text-[11.5px] text-brand">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Uploading…</span>
              </div>
            )}
          </div>
        )}

        <div className="px-3 pt-2.5 pb-1.5 space-y-1.5">
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            maxLength={10_000}
            onChange={(e) => onChange(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (isSending && onStop) {
                  e.preventDefault();
                  onStop();
                } else {
                  setSlashDismissed(true);
                  setMentionDismissed(true);
                }
                return;
              }
              if (e.key === 'ArrowUp' && !value && onEditLastUserMessage) {
                e.preventDefault();
                onEditLastUserMessage();
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (canSend) onSubmit();
              }
            }}
            placeholder={placeholder}
            style={{ height: '36px' }}
            className="w-full min-h-[36px] max-h-[168px] py-1.5 bg-transparent text-[13.5px] leading-[1.45] text-fg placeholder:text-fg-4 focus:outline-none resize-none overflow-y-auto block"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,.txt,.md,.csv,.json,audio/webm,audio/mpeg,audio/wav,audio/mp4"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  if (files.length > 0) onFilesSelected(files);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Attach file or screenshot"
                title="Attach screenshot, document, or audio"
                className="w-7 h-7 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-3 inline-flex items-center justify-center transition-colors shrink-0"
              >
                <Paperclip className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onToggleVoice && (
                isRecording ? (
                  <div className="inline-flex items-center gap-1 px-2 h-7 rounded-lg bg-danger/15 border border-danger/30 text-[11px] font-mono tabular-nums text-danger">
                    <span className="w-1.5 h-1.5 rounded-full bg-danger animate-pulse" />
                    <span>
                      {Math.floor(recordingSec / 60)}:
                      {String(recordingSec % 60).padStart(2, '0')}
                    </span>
                    <button
                      type="button"
                      onClick={onToggleVoice}
                      aria-label="Finish voice recording"
                      title="Finish & transcribe"
                      className="p-0.5 hover:text-fg"
                    >
                      <Square className="w-3 h-3 fill-danger" />
                    </button>
                    {onCancelVoice && (
                      <button
                        type="button"
                        onClick={onCancelVoice}
                        aria-label="Cancel voice recording"
                        title="Cancel recording"
                        className="p-0.5 hover:text-fg"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isTranscribing}
                    onClick={onToggleVoice}
                    aria-label="Voice input"
                    title={isTranscribing ? 'Transcribing voice note…' : 'Record voice prompt'}
                    className="w-7 h-7 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-3 inline-flex items-center justify-center transition-colors"
                  >
                    {isTranscribing ? (
                      <Loader2 className="w-4 h-4 animate-spin text-brand" />
                    ) : (
                      <Mic className="w-4 h-4" />
                    )}
                  </button>
                )
              )}

              {isSending && onStop ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop generating"
                  title="Stop (Esc)"
                  className="h-7 px-2.5 rounded-lg bg-danger/15 border border-danger/30 hover:bg-danger/25 text-[12px] font-medium text-danger inline-flex items-center gap-1.5 transition-colors"
                >
                  <Square className="w-3 h-3 fill-danger" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!canSend}
                  aria-label="Send message"
                  title="Send (Enter)"
                  className="h-7 w-7 sm:w-auto sm:px-2.5 rounded-lg bg-brand hover:opacity-90 text-[12px] font-medium text-white inline-flex items-center justify-center gap-1.5 transition-opacity disabled:opacity-40"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Send</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Quiet Command Hint */}
      <div className="px-1 text-[11px] text-fg-4 flex items-center justify-between gap-2">
        <span className="truncate">
          Type <span className="font-mono text-fg-3">/</span> for actions ·{' '}
          <span className="font-mono text-fg-3">@</span> to mention a campaign, inbox or lead
        </span>
      </div>
    </form>
  );
}
