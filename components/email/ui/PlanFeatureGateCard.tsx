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
    <div className="max-w-lg mx-auto my-10 p-6 rounded-xl bg-surface border border-tint/[0.08] text-center space-y-3">
      <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-500/25 flex items-center justify-center mx-auto">
        <Lock className="w-5 h-5 text-brand" />
      </div>
      <h3 className="text-sm font-semibold text-fg">{featureName} Requires Growth or Enterprise</h3>
      <p className="text-xs text-fg-3">
        Your workspace is currently on the{' '}
        <strong className="text-fg">{currentPlanName || 'Free'}</strong> plan. Upgrade in{' '}
        <strong className="text-fg">Settings &rarr; Billing &amp; Plans</strong> to unlock this
        capability.
      </p>
      <a
        href="/dashboard/email?tab=settings&section=billing"
        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-semibold text-white"
      >
        <Rocket className="w-3.5 h-3.5" />
        <span>View Plans &amp; Upgrade</span>
      </a>
    </div>
  );
}
