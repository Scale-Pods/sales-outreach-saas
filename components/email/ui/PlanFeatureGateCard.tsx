'use client';

import React from 'react';
import { Lock, Rocket } from 'lucide-react';

export function PlanFeatureGateCard({
  featureName,
  currentPlanName,
}: {
  featureName: string;
  currentPlanName?: string;
}) {
  return (
    <div className="max-w-lg mx-auto my-10 p-6 rounded-xl bg-[#101013] border border-white/[0.08] text-center space-y-3">
      <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-500/25 flex items-center justify-center mx-auto">
        <Lock className="w-5 h-5 text-indigo-300" />
      </div>
      <h3 className="text-sm font-semibold text-white">{featureName} Requires Growth or Enterprise</h3>
      <p className="text-xs text-zinc-400">
        Your workspace is currently on the{' '}
        <strong className="text-zinc-200">{currentPlanName || 'Free'}</strong> plan. Upgrade in{' '}
        <strong className="text-zinc-200">Settings &rarr; Billing &amp; Plans</strong> to unlock this
        capability.
      </p>
      <a
        href="/dashboard/email?tab=settings&section=billing"
        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
      >
        <Rocket className="w-3.5 h-3.5" />
        <span>View Plans &amp; Upgrade</span>
      </a>
    </div>
  );
}
