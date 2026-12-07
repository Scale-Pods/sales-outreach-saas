import React from 'react';
import { verifyUnsubscribeToken } from '@/lib/email/unsubscribe';
import { processWorkspaceUnsubscribe } from '@/app/api/email/unsubscribe/route';

export const dynamic = 'force-dynamic';

export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: { token?: string };
}) {
  const token = typeof searchParams?.token === 'string' ? searchParams.token : '';
  const verified = token ? verifyUnsubscribeToken(token) : null;

  let isSuccess = false;
  let message = 'Invalid or expired unsubscribe link.';

  if (!token) {
    message = 'Invalid or missing unsubscribe link.';
  } else if (verified) {
    const res = await processWorkspaceUnsubscribe(
      verified.campaignId,
      verified.leadId,
      'one_click_link'
    );
    if (res.found) {
      isSuccess = true;
      message = `You have been unsubscribed${res.campaignName ? ` from "${res.campaignName}" and all related sequences` : ''}. You will receive no further emails.`;
    } else {
      message = 'Subscription record not found.';
    }
  }

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex items-center justify-center p-4">
      <main className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#101013] p-8 text-center space-y-4">
        <div
          aria-hidden="true"
          className={`w-11 h-11 rounded-xl mx-auto flex items-center justify-center text-lg font-bold border ${
            isSuccess
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-400'
          }`}
        >
          {isSuccess ? '✓' : '!'}
        </div>
        <h1 className="text-lg font-semibold text-white">
          {isSuccess ? 'Unsubscribe Confirmed' : 'Unable to Unsubscribe'}
        </h1>
        <p className="text-xs text-zinc-400 leading-relaxed">{message}</p>
      </main>
    </div>
  );
}
