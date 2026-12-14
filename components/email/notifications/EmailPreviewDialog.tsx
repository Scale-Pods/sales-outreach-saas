'use client';

import React, { useMemo, useState } from 'react';
import { Eye, Mail } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Select,
} from '@/components/email/ui';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { renderReplyAlertEmail } from '@/lib/email/notification-template';

type PreviewCategory = 'positive' | 'negative' | 'ooo' | 'all' | 'disconnect';

const CATEGORY_SAMPLES: Record<
  PreviewCategory,
  {
    intent: string;
    summary: string;
    replySubject: string;
    replyBody: string;
  }
> = {
  positive: {
    intent: 'interested',
    summary: 'Prospect requested a 15-minute intro call next Tuesday afternoon.',
    replySubject: 'Re: Quick question about Q4 pipeline',
    replyBody:
      'Hi Naveen,\n\nThanks for reaching out — we are evaluating outbound automation right now. Let us schedule a 15-minute call next Tuesday at 2 PM.\n\nReference deck: https://acme-global.example/overview\n\nBest,\nAlex Rivera\n--\nSent from my iPhone\n\nOn Mon, Dec 14, 2026 at 10:00 AM Naveen wrote:\n> Quick follow-up on Q4 pipeline?',
  },
  negative: {
    intent: 'not_interested',
    summary: 'Prospect asked to close the loop for now.',
    replySubject: 'Re: Outbound automation idea',
    replyBody:
      'Thanks for following up, but we signed a multi-year vendor agreement last month so please take us off your list.',
  },
  ooo: {
    intent: 'out_of_office',
    summary: 'Automated away notice until January 5.',
    replySubject: 'Automatic reply: Out of Office',
    replyBody:
      'I am currently out of the office returning January 5 with limited access to email. For urgent matters contact ops@acme-global.example.',
  },
  all: {
    intent: 'question',
    summary: 'Prospect asked about HubSpot and CRM sync support.',
    replySubject: 'Re: Quick question about your workflow',
    replyBody:
      'Interesting note — does ScalePods support custom CRM field sync out of the box?',
  },
  disconnect: {
    intent: 'inbox_disconnect',
    summary: 'Sending inbox requires OAuth re-authorization to resume dispatch.',
    replySubject: 'Sending inbox alex@acme-global.example requires reconnect',
    replyBody:
      'Your Google OAuth refresh token was revoked or expired. Open Email Accounts to reconnect the mailbox.',
  },
};

export interface EmailPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  timezone?: string;
}

export function EmailPreviewDialog({
  open,
  onOpenChange,
  workspaceId,
  timezone = 'Asia/Kolkata',
}: EmailPreviewDialogProps) {
  const [category, setCategory] = useState<PreviewCategory>('positive');
  const [viewMode, setViewMode] = useState<'html' | 'text'>('html');

  const rendered = useMemo(() => {
    const sample = CATEGORY_SAMPLES[category];
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://sales.scalepods.tech';

    return renderReplyAlertEmail({
      workspaceId: workspaceId || '00000000-0000-0000-0000-000000000000',
      category,
      isTest: true,
      leadName: 'Alex Rivera',
      leadEmail: 'alex@acme-global.example',
      company: 'Acme Global',
      jobTitle: 'VP of Revenue',
      campaignName: 'Enterprise Q4 Outbound',
      stepOrder: 2,
      detectedIntent: sample.intent,
      aiSummary: sample.summary,
      receivedAt: new Date().toISOString(),
      timezone,
      replySubject: sample.replySubject,
      replyBodyText: sample.replyBody,
      threadKey: 'preview-thread-001',
      messageId: 'preview-msg-001',
      stopAlertsUrl: `${origin}/api/email/notifications/unsubscribe?token=preview`,
      baseUrl: origin,
    });
  }, [category, workspaceId, timezone]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl bg-surface border-line p-0 overflow-hidden">
        <DialogHeader className="bg-surface">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pr-8">
            <div className="min-w-0">
              <DialogTitle className="flex items-center gap-2 text-fg">
                <Eye className="w-4 h-4 text-brand shrink-0" />
                <span>Notification Email Preview</span>
              </DialogTitle>
              <DialogDescription className="text-fg-3 truncate">
                Exact alert email rendered with quoted history &amp; mobile signature stripped and links defanged.
              </DialogDescription>
            </div>
            <div className="w-full sm:w-52 shrink-0">
              <Select
                value={category}
                onValueChange={(val) => setCategory((val as PreviewCategory) || 'positive')}
                options={[
                  { value: 'positive', label: 'Positive reply alert' },
                  { value: 'negative', label: 'Negative / opt-out' },
                  { value: 'ooo', label: 'Out of office (OOO)' },
                  { value: 'all', label: 'All replies' },
                  { value: 'disconnect', label: 'Inbox disconnect' },
                ]}
              />
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-5 pb-24 sm:pb-6 space-y-4">
          <div className="rounded-xl border border-line bg-canvas px-3.5 py-2.5 flex items-center gap-2.5 text-xs">
            <Mail className="w-3.5 h-3.5 text-fg-3 shrink-0" />
            <span className="text-fg-3 shrink-0">Subject:</span>
            <span className="font-medium text-fg truncate">{rendered.subject}</span>
          </div>

          <Tabs value={viewMode} onValueChange={(v) => setViewMode(v === 'text' ? 'text' : 'html')}>
            <TabsList className="bg-canvas border border-line">
              <TabsTrigger value="html" className="text-xs">
                Rendered HTML
              </TabsTrigger>
              <TabsTrigger value="text" className="text-xs">
                Plain Text Fallback
              </TabsTrigger>
            </TabsList>

            <TabsContent value="html" className="mt-3">
              <iframe
                title="Reply alert email preview"
                sandbox=""
                srcDoc={rendered.html}
                className="w-full h-[460px] rounded-xl border border-line bg-white"
              />
            </TabsContent>

            <TabsContent value="text" className="mt-3">
              <pre className="w-full max-h-[460px] overflow-auto rounded-xl border border-line bg-canvas p-4 text-xs text-fg font-mono whitespace-pre-wrap leading-relaxed">
                {rendered.text}
              </pre>
            </TabsContent>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}
