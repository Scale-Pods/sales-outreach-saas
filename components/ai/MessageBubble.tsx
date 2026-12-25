'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Compass,
  Copy,
  FileText,
  Image as ImageIcon,
  LifeBuoy,
  Link2,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
  Zap,
} from 'lucide-react';
import { LogoMark } from '@/components/brand/logo';
import { SafeAiMarkdown } from '@/components/email/SafeAiMarkdown';
import { ToolTimeline } from './ToolTimeline';
import { ActionCard } from './ActionCard';
import { SourcesPopover } from './SourcesPopover';
import { SuggestedChips } from './SuggestedChips';
import type {
  AiMessageRecord,
  DrawerSourceItem,
  MessageRuntimeMeta,
} from './types';
import { CreditCoin } from '@/components/platform/credit-coin';

const DOWN_REASON_CHIPS = [
  'Inaccurate',
  'Incomplete',
  'Wrong action',
  'Too verbose',
];

export interface MessageBubbleProps {
  msg: AiMessageRecord;
  duplicateCount?: number;
  showAvatar?: boolean;
  isLatestAssistant?: boolean;
  isHighlighted?: boolean;
  isBusy?: boolean;
  hideSuggestions?: boolean;
  executingMsgId?: string | null;
  runtimeMeta?: MessageRuntimeMeta;
  activeSessionId?: string | null;
  currentPath?: string;
  prevUserPrompt?: string;
  onNavigateInternal: (route: string) => void;
  onSendPrompt: (
    prompt: string,
    opts?: { confirmMetered?: boolean }
  ) => void;
  onEditUserMessage?: (content: string) => void;
  onDecision: (
    messageId: string,
    decision: 'approve' | 'cancel',
    opts?: { actionIndex?: number; approveAll?: boolean }
  ) => void;
  onEditAction?: (action: any) => void;
  onFeedback: (messageId: string, vote: 'up' | 'down', reason?: string) => void;
  onRegenerate?: (prompt: string) => void;
  onOpenSourcesModal?: (sources: DrawerSourceItem[], triggerEl: HTMLElement | null) => void;
  onOpenSupport?: (msg: AiMessageRecord) => void;
}

export const MessageBubble = React.memo(function MessageBubble({
  msg,
  duplicateCount = 1,
  showAvatar = true,
  isLatestAssistant = false,
  isHighlighted = false,
  isBusy = false,
  hideSuggestions = false,
  executingMsgId = null,
  runtimeMeta,
  activeSessionId,
  currentPath = '/dashboard/email',
  prevUserPrompt = '',
  onNavigateInternal,
  onSendPrompt,
  onEditUserMessage,
  onDecision,
  onEditAction,
  onFeedback,
  onRegenerate,
  onOpenSourcesModal,
  onOpenSupport,
}: MessageBubbleProps) {
  const [copiedReply, setCopiedReply] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [thanksNotice, setThanksNotice] = useState(false);
  const [showDownReason, setShowDownReason] = useState(false);
  const [downReasonText, setDownReasonText] = useState('');
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const isUser = msg.role === 'user';
  const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];

  if (isUser) {
    return (
      <div
        data-ai-message-id={msg.id}
        className={`group/user flex flex-col items-end gap-1 ${
          isHighlighted ? 'rounded-xl p-1.5 bg-brand/10 ring-1 ring-brand/50' : ''
        }`}
      >
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 justify-end max-w-[85%]">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="rounded-lg border border-line bg-surface-2 p-1.5 flex items-center gap-2 text-[11px] text-fg-2"
              >
                {att.kind === 'image' && att.signed_url ? (
                  <img
                    src={att.signed_url}
                    alt={att.file_name}
                    className="w-12 h-9 object-cover rounded border border-line"
                  />
                ) : att.kind === 'image' ? (
                  <ImageIcon className="w-3.5 h-3.5 text-brand" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-brand" />
                )}
                <span className="max-w-[140px] truncate font-mono">{att.file_name}</span>
              </div>
            ))}
          </div>
        )}

        <div className="w-fit max-w-[85%] rounded-2xl rounded-tr-sm bg-surface-2 border border-line px-3.5 py-2 text-[13.5px] leading-[1.55] text-fg whitespace-pre-wrap break-words text-left">
          {msg.content}
        </div>

        <div className="flex items-center gap-1.5">
          {duplicateCount > 1 && (
            <span className="px-1.5 py-0.5 rounded-full bg-surface-2 border border-line text-[10px] font-mono tabular-nums text-fg-3">
              Sent ×{duplicateCount}
            </span>
          )}
          <div className="flex items-center gap-0.5 opacity-0 group-hover/user:opacity-100 focus-within:opacity-100 transition-opacity duration-150">
            {onEditUserMessage && (
              <button
                type="button"
                onClick={() => onEditUserMessage(msg.content)}
                aria-label="Edit message"
                title="Edit in composer"
                className="p-1 rounded-md text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onSendPrompt(msg.content)}
              aria-label="Resend message"
              title="Resend"
              className="p-1 rounded-md text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors disabled:opacity-40"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    );
  }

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

  const stagedCards =
    Array.isArray(msg.pending_actions) && msg.pending_actions.length > 0
      ? msg.pending_actions
      : msg.pending_action
      ? [msg.pending_action]
      : [];
  const cardStatuses = stagedCards.map((_, cIdx) => {
    const s = Array.isArray(msg.action_statuses) ? msg.action_statuses[cIdx] : undefined;
    return s || msg.action_status || 'pending';
  });
  const pendingIndicesCount = cardStatuses.filter((s) => s === 'pending').length;

  const totalTokens = runtimeMeta?.usage?.tokens
    ? runtimeMeta.usage.tokens.input + runtimeMeta.usage.tokens.output
    : null;
  const toolCount = runtimeMeta?.usage?.toolSummary?.length || 0;

  // Hide step pill if no real tool calls ran
  const realSteps = Array.isArray(msg.progress_steps)
    ? msg.progress_steps.filter((s) => {
        const label = typeof s === 'string' ? s : s.label;
        return Boolean(label && !/^(greeting|chatting|thinking)\b/i.test(label.trim()));
      })
    : [];

  const modelLabel = msg.model_used || runtimeMeta?.usage?.model;

  return (
    <div
      data-ai-message-id={msg.id}
      className={`group/msg flex items-start gap-2.5 ${
        isHighlighted
          ? 'rounded-xl p-2 -mx-2 bg-brand/10 ring-1 ring-brand/40 transition-all'
          : ''
      }`}
    >
      {/* Assistant Avatar only on first message in a group */}
      <div className="w-6 shrink-0 pt-0.5">
        {showAvatar && (
          <LogoMark size={24} />
        )}
      </div>

      {/* Single consistent content column */}
      <div className="flex-1 min-w-0 space-y-2.5">
        {realSteps.length > 0 && <ToolTimeline steps={realSteps} />}

        {msg.content && (
          <SafeAiMarkdown content={msg.content} onNavigateInternal={onNavigateInternal} />
        )}

        {msg.stopped && (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-surface-2 border border-line text-[11.5px] text-fg-3">
            Generation stopped
          </div>
        )}

        {lowCreditNotice && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-warning/10 border border-warning/30 text-[12px] text-warning">
            <span>Free Help &amp; Navigation stay active; live workspace tools require AI credits.</span>
            <button
              type="button"
              onClick={() => onNavigateInternal('/dashboard/billing')}
              className="px-2.5 py-1 rounded-lg bg-surface border border-line text-warning hover:text-fg whitespace-nowrap shrink-0 font-medium"
            >
              Billing →
            </button>
          </div>
        )}

        {navActions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {navActions.map((nav, nIdx) => (
              <button
                key={`${msg.id}-nav-${nIdx}`}
                type="button"
                onClick={() => onNavigateInternal(nav.route)}
                title={nav.reason || nav.route}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-surface-2 border border-line hover:border-brand/50 text-[12px] font-medium text-fg transition-colors group"
              >
                <Compass className="w-3.5 h-3.5 text-brand" />
                <span>{nav.label}</span>
                <ArrowRight className="w-3 h-3 text-fg-3 group-hover:text-brand transition-transform group-hover:translate-x-0.5" />
              </button>
            ))}
          </div>
        )}

        {upgradeAction && isLatestAssistant && (
          <div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onSendPrompt(upgradeAction.prompt, { confirmMetered: true })}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-brand/15 border border-brand/35 hover:bg-brand/25 text-[12px] font-medium text-fg transition-colors disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5 text-warning" />
              <span>{upgradeAction.label}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {stagedCards.length > 0 && (
          <div className="space-y-3">
            {stagedCards.length > 1 && pendingIndicesCount > 1 && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-surface-2 border border-brand/35 text-[12px]">
                <span className="text-fg font-medium tabular-nums">
                  {pendingIndicesCount} actions awaiting approval
                </span>
                <button
                  type="button"
                  disabled={executingMsgId === msg.id}
                  onClick={() => onDecision(msg.id, 'approve', { approveAll: true })}
                  className="h-7 px-3 rounded-lg bg-brand hover:opacity-90 text-[11.5px] font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Check className="w-3 h-3" />
                  Approve all ({pendingIndicesCount})
                </button>
              </div>
            )}

            {stagedCards.map((pa, cardIdx) => (
              <ActionCard
                key={`${msg.id}-card-${cardIdx}`}
                action={pa}
                status={cardStatuses[cardIdx] || 'pending'}
                index={cardIdx}
                totalCount={stagedCards.length}
                isBusy={executingMsgId === msg.id}
                executionSummary={
                  cardIdx === stagedCards.length - 1 ? msg.execution_summary : undefined
                }
                onApprove={() => onDecision(msg.id, 'approve', { actionIndex: cardIdx })}
                onReject={() => onDecision(msg.id, 'cancel', { actionIndex: cardIdx })}
                onEdit={onEditAction ? () => onEditAction(pa) : undefined}
                onNavigate={onNavigateInternal}
              />
            ))}
          </div>
        )}

        {sources.length > 0 && (
          <SourcesPopover sources={sources} onOpenModal={onOpenSourcesModal} />
        )}

        {/* Message Footer: Dim by default, full on hover/focus, always visible on latest */}
        <div
          className={`flex items-center justify-between gap-2 pt-0.5 transition-opacity duration-150 ${
            isLatestAssistant || menuOpen
              ? 'opacity-100'
              : 'opacity-45 group-hover/msg:opacity-100 focus-within:opacity-100'
          }`}
        >
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(msg.content || '').catch(() => {});
                setCopiedReply(true);
                setTimeout(() => setCopiedReply(false), 1500);
              }}
              aria-label="Copy reply"
              title="Copy reply"
              className="p-1.5 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
            >
              {copiedReply ? (
                <Check className="w-3.5 h-3.5 text-success" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                onFeedback(msg.id, 'up');
                setThanksNotice(true);
                setShowDownReason(false);
                setTimeout(() => setThanksNotice(false), 2000);
              }}
              aria-label="Mark reply helpful"
              aria-pressed={msg.feedback === 'up'}
              title="Helpful"
              className={`p-1.5 rounded-lg hover:bg-surface-2 transition-colors ${
                msg.feedback === 'up' ? 'text-success' : 'text-fg-3 hover:text-fg'
              }`}
            >
              <ThumbsUp className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                onFeedback(msg.id, 'down');
                setShowDownReason(true);
                setThanksNotice(false);
              }}
              aria-label="Mark reply needs improvement"
              aria-pressed={msg.feedback === 'down'}
              title="Needs improvement"
              className={`p-1.5 rounded-lg hover:bg-surface-2 transition-colors ${
                msg.feedback === 'down' ? 'text-danger' : 'text-fg-3 hover:text-fg'
              }`}
            >
              <ThumbsDown className="w-3.5 h-3.5" />
            </button>

            {prevUserPrompt && onRegenerate && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onRegenerate(prevUserPrompt)}
                aria-label="Regenerate reply"
                title="Regenerate"
                className="p-1.5 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}

            <div className="relative" ref={menuWrapRef}>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setMenuOpen(false);
                }}
                aria-label="More message actions"
                title="More actions"
                className="p-1.5 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  aria-label="Message actions"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setMenuOpen(false);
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
                  className="absolute left-0 bottom-9 w-60 rounded-xl border border-line bg-surface shadow-xl py-1.5 z-40 text-[12px]"
                >
                  <div
                    aria-hidden="true"
                    className="absolute -bottom-1.5 left-3 w-2.5 h-2.5 rotate-45 bg-surface border-r border-b border-line"
                  />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const origin =
                        typeof window !== 'undefined' ? window.location.origin : '';
                      const deepUrl = activeSessionId
                        ? `${origin}${currentPath}?aiSession=${encodeURIComponent(
                            activeSessionId
                          )}&aiMsg=${encodeURIComponent(msg.id)}`
                        : `${origin}${currentPath}`;
                      navigator.clipboard?.writeText(deepUrl).catch(() => {});
                      setCopiedLink(true);
                      setTimeout(() => {
                        setCopiedLink(false);
                        setMenuOpen(false);
                      }, 900);
                    }}
                    className="w-full px-3 py-1.5 text-left text-fg hover:bg-surface-2 flex items-center gap-2 transition-colors"
                  >
                    {copiedLink ? (
                      <Check className="w-3.5 h-3.5 text-success shrink-0" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                    )}
                    <span>{copiedLink ? 'Link copied' : 'Copy message link'}</span>
                  </button>

                  {onOpenSupport && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenSupport(msg);
                      }}
                      className="w-full px-3 py-1.5 text-left text-fg hover:bg-surface-2 flex items-center gap-2 transition-colors"
                    >
                      <LifeBuoy className="w-3.5 h-3.5 text-brand shrink-0" />
                      <span>Send to support</span>
                    </button>
                  )}

                  {runtimeMeta?.usage && (
                    <div className="mt-1 pt-1.5 px-3 pb-1 border-t border-line text-[11px] text-fg-3 space-y-1 tabular-nums">
                      <div className="flex items-center justify-between">
                        <span>Credits used</span>
                        <span className="font-mono text-fg-2">
                          <CreditCoin size={12} className="mr-1" />
                          {Number(runtimeMeta.usage.creditsCharged || 0).toFixed(2)} cr
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span>Tokens / Tools</span>
                        <span className="font-mono text-fg-2">
                          {totalTokens ?? 0} tok · {toolCount} {toolCount === 1 ? 'tool' : 'tools'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {thanksNotice && (
              <span className="ml-1.5 text-[11px] text-success font-medium">Thanks!</span>
            )}
          </div>

          {modelLabel && (
            <span
              title={`Answered by ${modelLabel}`}
              className="text-[11px] text-fg-4 font-mono tabular-nums truncate"
            >
              {modelLabel}
              {runtimeMeta?.usage
                ? ` · ${Number(runtimeMeta.usage.creditsCharged || 0).toFixed(2)} cr`
                : ''}
            </span>
          )}
        </div>

        {/* Optional Thumbs-Down Reason Chips + Input */}
        {showDownReason && (
          <div className="rounded-xl border border-line bg-surface-2/60 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {DOWN_REASON_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => {
                    onFeedback(msg.id, 'down', chip);
                    setShowDownReason(false);
                    setThanksNotice(true);
                    setTimeout(() => setThanksNotice(false), 2000);
                  }}
                  className="px-2 py-1 rounded-md bg-surface border border-line hover:border-brand/40 text-[11px] text-fg-2 hover:text-fg transition-colors"
                >
                  {chip}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={downReasonText}
                onChange={(e) => setDownReasonText(e.target.value)}
                placeholder="Optional: what missed the mark?"
                maxLength={500}
                className="flex-1 h-7 px-2.5 rounded-lg bg-surface border border-line text-[11.5px] text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand"
              />
              <button
                type="button"
                onClick={() => {
                  onFeedback(msg.id, 'down', downReasonText || 'needs_improvement');
                  setShowDownReason(false);
                  setDownReasonText('');
                  setThanksNotice(true);
                  setTimeout(() => setThanksNotice(false), 2000);
                }}
                className="h-7 px-2.5 rounded-lg bg-brand text-[11px] font-medium text-white"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setShowDownReason(false)}
                className="h-7 px-2 rounded-lg text-[11px] text-fg-3 hover:text-fg"
              >
                Skip
              </button>
            </div>
          </div>
        )}

        {isLatestAssistant && followUps.length > 0 && (
          <SuggestedChips
            suggestions={followUps}
            hidden={hideSuggestions}
            onSelect={(p) => onSendPrompt(p)}
            disabled={isBusy}
          />
        )}
      </div>
    </div>
  );
});
