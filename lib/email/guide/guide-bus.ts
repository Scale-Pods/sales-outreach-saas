'use client';

import { useEffect, useState } from 'react';
import type { EmailGuideStepId } from './types';

const STEP_EVENT = 'sp:email-guide-step';
const REFRESH_EVENT = 'sp:email-setup-refresh';

let activeStepId: EmailGuideStepId | null = null;

export function emitEmailGuideStep(stepId: EmailGuideStepId | null) {
  if (activeStepId === stepId) return;
  activeStepId = stepId;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STEP_EVENT, { detail: stepId }));
  }
}

export function emitEmailSetupRefresh() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REFRESH_EVENT));
  }
}

export function emitCampaignSubTab(subTab: string) {
  if (typeof window !== 'undefined' && subTab) {
    window.dispatchEvent(
      new CustomEvent('scalepods:campaign-subtab', { detail: { subTab } })
    );
  }
}

export function useEmailGuideActiveStep(): EmailGuideStepId | null {
  const [stepId, setStepId] = useState<EmailGuideStepId | null>(activeStepId);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<EmailGuideStepId | null>).detail ?? null;
      setStepId(detail);
    };
    window.addEventListener(STEP_EVENT, handler);
    setStepId(activeStepId);
    return () => window.removeEventListener(STEP_EVENT, handler);
  }, []);

  return stepId;
}

export function subscribeEmailSetupRefresh(onRefresh: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => onRefresh();
  window.addEventListener(REFRESH_EVENT, handler);
  window.addEventListener('scalepods:data-mutated', handler);
  return () => {
    window.removeEventListener(REFRESH_EVENT, handler);
    window.removeEventListener('scalepods:data-mutated', handler);
  };
}

/**
 * Smoothly scrolls to `[data-guide="<attr>"]` if present in the DOM and applies a
 * non-blocking 4-second pulsing highlight ring that clears on click or timeout.
 */
export function highlightEmailGuideTarget(attr: string) {
  if (typeof document === 'undefined' || !attr) return;
  const el = document.querySelector<HTMLElement>(`[data-guide~="${attr}"]`);
  if (!el) return;

  el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });

  const prevOutline = el.style.outline;
  const prevOutlineOffset = el.style.outlineOffset;
  const prevBoxShadow = el.style.boxShadow;
  const prevTransition = el.style.transition;

  el.style.transition = 'box-shadow 250ms ease, outline 250ms ease';
  el.style.outline = '2px solid rgba(59, 130, 246, 0.85)';
  el.style.outlineOffset = '4px';
  el.style.boxShadow = '0 0 0 6px rgba(37, 99, 235, 0.18), 0 0 28px rgba(37, 99, 235, 0.28)';

  let cleared = false;
  const cleanup = () => {
    if (cleared) return;
    cleared = true;
    el.style.outline = prevOutline;
    el.style.outlineOffset = prevOutlineOffset;
    el.style.boxShadow = prevBoxShadow;
    el.style.transition = prevTransition;
    el.removeEventListener('pointerdown', cleanup);
  };

  el.addEventListener('pointerdown', cleanup, { once: true });
  window.setTimeout(cleanup, 4000);
}
