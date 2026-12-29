'use client';

import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** Counts from one balance to the next, so the change is seen. Jumps straight there with reduced motion. */
function useCountTo(from: number, to: number, ms = 900): number {
  const [value, setValue] = useState(from);
  useEffect(() => {
    if (typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setValue(to);
      return;
    }
    let frame = 0;
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / ms);
      setValue(from + (to - from) * (1 - Math.pow(1 - t, 3)));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [from, to, ms]);
  return value;
}

/** What the last search or reveal cost, with the balance before and after. */
export function CreditChange({ used, before, after }: { used: number; before: number; after: number }) {
  const shown = useCountTo(before, after);
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 tabular-nums" role="status">
      <span className={used > 0 ? 'font-medium text-fg' : 'text-fg-2'}>
        Last run used {fmt(used)} credit{used === 1 ? '' : 's'}
      </span>
      <span className="inline-flex items-center gap-1 text-fg-3">
        {fmt(before)}
        <ArrowRight className="w-3 h-3" aria-label="to" />
        <span className="font-medium text-fg">{fmt(Math.round(shown * 100) / 100)}</span>
      </span>
    </p>
  );
}
