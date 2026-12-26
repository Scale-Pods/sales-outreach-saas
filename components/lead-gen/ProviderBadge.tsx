'use client';

import React from 'react';
export { PROVIDER_PRICING, estimateCredits } from '@/lib/lead-gen/pricing';

export function ProviderLogo({ provider, className = 'w-3.5 h-3.5' }: { provider: string; className?: string }) {
  const key = provider.toLowerCase();

  if (key === 'apollo') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="#FACC15" fillOpacity="0.16" stroke="#FACC15" strokeWidth="1.6" />
        <path
          d="M12 6.5L16.5 17H14.2L13.2 14.5H10.8L9.8 17H7.5L12 6.5ZM12 9.6L11.3 12.6H12.7L12 9.6Z"
          fill="#FACC15"
        />
      </svg>
    );
  }

  if (key === 'hunter') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="#FA5320" fillOpacity="0.16" stroke="#FA5320" strokeWidth="1.6" />
        <circle cx="12" cy="12" r="4.2" stroke="#FA5320" strokeWidth="1.6" />
        <path d="M12 5.5V8M12 16V18.5M5.5 12H8M16 12H18.5" stroke="#FA5320" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }

  if (key === 'prospeo') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="5" fill="#10B981" fillOpacity="0.16" stroke="#10B981" strokeWidth="1.6" />
        <path d="M9.5 16.5V7.5H13a2.75 2.75 0 0 1 0 5.5H9.5" stroke="#10B981" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (key === 'forager') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="#38BDF8" fillOpacity="0.16" stroke="#38BDF8" strokeWidth="1.6" />
        <path d="M9.5 17V7H15.5M9.5 12H14" stroke="#38BDF8" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (key === 'pdl') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 2.5L20 7.2V16.8L12 21.5L4 16.8V7.2L12 2.5Z"
          fill="#6366F1"
          fillOpacity="0.18"
          stroke="#6366F1"
          strokeWidth="1.6"
        />
        <circle cx="12" cy="12" r="2.8" fill="#6366F1" />
        <path d="M12 6.5V9.2M16.8 14.8L14.4 13.4M7.2 14.8L9.6 13.4" stroke="#6366F1" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="4" fill="#3F3F46" fillOpacity="0.4" stroke="#71717A" strokeWidth="1.5" />
      <path d="M8 9L11 12L8 15M13 15H16" stroke="rgb(var(--fg-3))" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ProviderBadge({ provider }: { provider: string }) {
  const key = provider.toLowerCase();
  const label = key === 'apollo' ? 'Apollo' : key === 'hunter' ? 'Hunter' : key === 'pdl' ? 'PDL' : key === 'prospeo' ? 'Prospeo' : key === 'forager' ? 'Forager' : provider;
  const styles =
    key === 'apollo'
      ? 'bg-warning/10 text-warning border-warning/25'
      : key === 'hunter'
      ? 'bg-orange-500/10 text-warning border-orange-500/25'
      : key === 'pdl'
      ? 'bg-brand/10 text-brand border-brand/25'
      : key === 'prospeo'
      ? 'bg-success/10 text-success border-success/25'
      : key === 'forager'
      ? 'bg-brand/10 text-brand border-brand/25'
      : 'bg-surface-3 text-fg-2 border-tint/[0.08]';

  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${styles}`}>
      <ProviderLogo provider={key} className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}
