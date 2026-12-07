'use client';

import React from 'react';

export function SkeletonBlock({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-lg skeleton-shimmer border border-white/[0.04] ${className}`}
    />
  );
}

export function KpiRowSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-${Math.min(4, count)} gap-3`}>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="p-5 rounded-xl bg-[#101013] border border-white/[0.08] space-y-3"
        >
          <SkeletonBlock className="h-3 w-24" />
          <SkeletonBlock className="h-7 w-20" />
          <SkeletonBlock className="h-2.5 w-32" />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="rounded-xl bg-[#101013] border border-white/[0.08] overflow-hidden">
      <div className="px-4 py-3 border-b border-white/[0.08] flex items-center gap-4">
        {Array.from({ length: cols }).map((_, idx) => (
          <SkeletonBlock key={idx} className="h-3 flex-1 max-w-[140px]" />
        ))}
      </div>
      <div className="divide-y divide-white/[0.06]">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className="px-4 py-3.5 flex items-center gap-4">
            {Array.from({ length: cols }).map((__, cIdx) => (
              <SkeletonBlock
                key={cIdx}
                className={`h-3.5 flex-1 ${cIdx === 0 ? 'max-w-[200px]' : 'max-w-[120px]'}`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardGridSkeleton({ cards = 4 }: { cards?: number }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
      {Array.from({ length: cards }).map((_, idx) => (
        <div
          key={idx}
          className="p-5 rounded-xl bg-[#101013] border border-white/[0.08] space-y-4"
        >
          <div className="flex items-center justify-between">
            <SkeletonBlock className="h-5 w-20" />
            <SkeletonBlock className="h-4 w-14" />
          </div>
          <SkeletonBlock className="h-8 w-24" />
          <div className="space-y-2 pt-2 border-t border-white/[0.06]">
            <SkeletonBlock className="h-3 w-full" />
            <SkeletonBlock className="h-3 w-5/6" />
            <SkeletonBlock className="h-3 w-4/5" />
          </div>
          <SkeletonBlock className="h-9 w-full mt-2" />
        </div>
      ))}
    </div>
  );
}

export function SplitPaneSkeleton() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[540px]">
      <div className="lg:col-span-4 rounded-xl bg-[#101013] border border-white/[0.08] p-3 space-y-2.5">
        <SkeletonBlock className="h-9 w-full" />
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="p-3 rounded-lg bg-[#16161A]/60 border border-white/[0.05] space-y-2">
            <div className="flex items-center justify-between">
              <SkeletonBlock className="h-3.5 w-32" />
              <SkeletonBlock className="h-3 w-12" />
            </div>
            <SkeletonBlock className="h-3 w-4/5" />
          </div>
        ))}
      </div>
      <div className="lg:col-span-8 rounded-xl bg-[#101013] border border-white/[0.08] p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-4">
          <div className="space-y-2">
            <SkeletonBlock className="h-4 w-56" />
            <SkeletonBlock className="h-3 w-36" />
          </div>
          <SkeletonBlock className="h-8 w-28" />
        </div>
        <div className="space-y-3 pt-2">
          <SkeletonBlock className="h-24 w-full" />
          <SkeletonBlock className="h-20 w-5/6" />
        </div>
      </div>
    </div>
  );
}
