'use client';

import React from 'react';

const SIZE_MAP = {
  xs: 14,
  sm: 18,
  md: 36,
  lg: 48,
} as const;

type IconSize = keyof typeof SIZE_MAP | number;

function resolveSize(size: IconSize | undefined, fallback: number): number {
  if (typeof size === 'number') return size;
  if (size && size in SIZE_MAP) return SIZE_MAP[size];
  return fallback;
}

const getRingDots = (count: number, orbit: number, r: number, cx = 30, cy = 30) =>
  Array.from({ length: count }, (_, i) => {
    const rad = (((i * 360) / count - 90) * Math.PI) / 180;
    return {
      x: +(cx + orbit * Math.cos(rad)).toFixed(2),
      y: +(cy + orbit * Math.sin(rad)).toFixed(2),
      r,
    };
  });

const POD_INNER_DOTS = getRingDots(8, 14, 2.8, 30, 30);
const POD_OUTER_DOTS = getRingDots(14, 22.5, 2.3, 30, 30);
const MICRO_6_DOTS = getRingDots(6, 8, 1.65, 12, 12);
const MICRO_8_DOTS = getRingDots(8, 7.9, 1.55, 12, 12);

/**
 * ScalePods 23-dot Orbital Resonance loader ported from showcase.
 * Pure CSS transform + opacity keyframes (60fps GPU-composited, zero JS loop).
 */
export const ScalePodsOrbitalLoader = React.memo(function ScalePodsOrbitalLoader({
  size = 'md',
  mode = 'loader',
  label,
  className = '',
}: {
  size?: IconSize;
  mode?: 'loader' | 'ambient';
  label?: string;
  className?: string;
}) {
  const px = resolveSize(size, 36);
  const innerDur = mode === 'ambient' ? '8.4s' : '4.4s';
  const outerDur = mode === 'ambient' ? '11.6s' : '6.4s';
  const pulseDur = mode === 'ambient' ? '4.2s' : '2.2s';

  return (
    <div className={`inline-flex flex-col items-center justify-center gap-2.5 shrink-0 ${className}`}>
      <svg
        width={px}
        height={px}
        viewBox="0 0 60 60"
        fill="currentColor"
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        className="shrink-0"
      >
        <circle
          cx={30}
          cy={30}
          r={6.5}
          className="sp-breathe-core"
          style={{ animationDuration: pulseDur }}
        />
        <g className="sp-ring-inner-harmonic" style={{ animationDuration: innerDur }}>
          {POD_INNER_DOTS.map((d, i) => (
            <circle
              key={`in-${i}`}
              cx={d.x}
              cy={d.y}
              r={d.r}
              className="sp-breathe-dot"
              style={{
                animationDuration: pulseDur,
                animationDelay: `${(0.18 + i * 0.04).toFixed(2)}s`,
              }}
            />
          ))}
        </g>
        <g className="sp-ring-outer-harmonic" style={{ animationDuration: outerDur }}>
          {POD_OUTER_DOTS.map((d, i) => (
            <circle
              key={`out-${i}`}
              cx={d.x}
              cy={d.y}
              r={d.r}
              className="sp-breathe-dot"
              style={{
                animationDuration: pulseDur,
                animationDelay: `${(0.42 + i * 0.03).toFixed(2)}s`,
              }}
            />
          ))}
        </g>
      </svg>
      {label && <span className="text-xs font-mono text-zinc-400">{label}</span>}
    </div>
  );
});

/**
 * Compact 14px-20px Pod Geometry micro-loaders for buttons, inline AI steps, and thinking states.
 */
export const ScalePodsMicroLoader = React.memo(function ScalePodsMicroLoader({
  variant = 'orbit',
  size = 16,
  className = '',
  ariaLabel,
}: {
  variant?: 'orbit' | 'pulse' | 'tick' | 'thinking';
  size?: IconSize;
  className?: string;
  ariaLabel?: string;
}) {
  const px = resolveSize(size, 16);

  if (variant === 'thinking') {
    return (
      <svg
        width={Math.round(px * 1.25)}
        height={px}
        viewBox="0 0 24 16"
        fill="currentColor"
        aria-label={ariaLabel}
        aria-hidden={ariaLabel ? undefined : true}
        className={`shrink-0 ${className}`}
      >
        <circle cx={5} cy={9} r={2.2} className="sp-micro-think-dot" style={{ animationDelay: '0s' }} />
        <circle cx={12} cy={9} r={2.5} className="sp-micro-think-dot" style={{ animationDelay: '0.16s' }} />
        <circle cx={19} cy={9} r={2.2} className="sp-micro-think-dot" style={{ animationDelay: '0.32s' }} />
      </svg>
    );
  }

  const dots = variant === 'orbit' ? MICRO_6_DOTS : MICRO_8_DOTS;

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      className={`shrink-0 ${className}`}
    >
      <circle
        cx={12}
        cy={12}
        r={variant === 'tick' ? 2.4 : 2.6}
        opacity={variant === 'tick' ? 0.85 : 1}
        className={variant === 'pulse' ? 'sp-micro-pulse-dot' : undefined}
      />
      <g className={variant === 'orbit' ? 'sp-micro-orbit' : undefined}>
        {dots.map((d, i) => (
          <circle
            key={i}
            cx={d.x}
            cy={d.y}
            r={variant === 'pulse' ? 1.5 : 1.6}
            opacity={variant === 'orbit' ? +(0.35 + (i / dots.length) * 0.65).toFixed(2) : 1}
            className={
              variant === 'pulse'
                ? 'sp-micro-pulse-dot'
                : variant === 'tick'
                ? 'sp-micro-tick-dot'
                : undefined
            }
            style={
              variant === 'pulse'
                ? { animationDelay: `${(0.2 + i * 0.04).toFixed(2)}s` }
                : variant === 'tick'
                ? { animationDelay: `${(i * 0.12).toFixed(2)}s` }
                : undefined
            }
          />
        ))}
      </g>
    </svg>
  );
});

/**
 * Pure CSS rotating radar sweep for inbox sync, deliverability diagnostics, and email verification scanners.
 */
export const ScalePodsSignalRadar = React.memo(function ScalePodsSignalRadar({
  size = 18,
  fast = false,
  className = '',
  ariaLabel,
}: {
  size?: IconSize;
  fast?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const px = resolveSize(size, 18);

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 60 60"
      fill="currentColor"
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      className={`shrink-0 ${className}`}
    >
      <circle cx={30} cy={30} r={14} fill="none" stroke="currentColor" strokeWidth={1.6} strokeOpacity={0.22} />
      <circle cx={30} cy={30} r={22.5} fill="none" stroke="currentColor" strokeWidth={1.4} strokeOpacity={0.16} />
      <g
        className="sp-radar-sweep"
        style={{ animationDuration: fast ? '0.95s' : '2.1s' }}
      >
        <path d="M 30 30 L 30 5 A 25 25 0 0 0 7.5 19.5 Z" fill="currentColor" fillOpacity={0.28} />
        <line x1={30} y1={30} x2={30} y2={5} stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeOpacity={0.9} />
      </g>
      {POD_INNER_DOTS.map((d, i) => (
        <circle key={`sr-${i}`} cx={d.x} cy={d.y} r={2.2} fillOpacity={0.45} />
      ))}
      <circle cx={30} cy={30} r={6} />
    </svg>
  );
});

/**
 * Crisp SVG stroke-dashoffset draw-in confirmation checkmark (ported from Verification Sweep core).
 * Runs a single 280ms draw-in on mount — zero ongoing CPU usage.
 */
export const ScalePodsCheckDraw = React.memo(function ScalePodsCheckDraw({
  size = 14,
  className = 'text-emerald-400',
  withRing = false,
  ariaLabel,
}: {
  size?: IconSize;
  className?: string;
  withRing?: boolean;
  ariaLabel?: string;
}) {
  const px = resolveSize(size, 14);

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 24 24"
      fill="none"
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      className={`shrink-0 ${className}`}
    >
      {withRing && (
        <circle
          cx={12}
          cy={12}
          r={10}
          fill="currentColor"
          fillOpacity={0.16}
          stroke="currentColor"
          strokeWidth={1.6}
          strokeOpacity={0.45}
        />
      )}
      <path
        d="M 6.5 12.5 L 10.2 16.2 L 17.5 8.5"
        stroke="currentColor"
        strokeWidth={2.25}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="sp-check-draw"
      />
    </svg>
  );
});

const BEACON_COLORS = {
  emerald: { dot: 'bg-emerald-400', ring: 'bg-emerald-400/60' },
  blue: { dot: 'bg-blue-400', ring: 'bg-blue-400/60' },
  amber: { dot: 'bg-amber-400', ring: 'bg-amber-400/60' },
  rose: { dot: 'bg-rose-400', ring: 'bg-rose-400/60' },
  zinc: { dot: 'bg-zinc-500', ring: 'bg-zinc-500/40' },
} as const;

/**
 * Lightweight status beacon dot for Active campaigns, Active AI agents, and Connected inboxes.
 * Uses pure CSS transform + opacity only when active; renders a static dot when inactive.
 */
export const ScalePodsStatusBeacon = React.memo(function ScalePodsStatusBeacon({
  active = false,
  color = 'emerald',
  className = '',
}: {
  active?: boolean;
  color?: keyof typeof BEACON_COLORS;
  className?: string;
}) {
  const palette = BEACON_COLORS[color] || BEACON_COLORS.emerald;
  return (
    <span className={`relative inline-flex items-center justify-center w-2 h-2 shrink-0 ${className}`} aria-hidden="true">
      {active && (
        <span className={`absolute inset-0 rounded-full sp-status-breathe ${palette.ring}`} />
      )}
      <span className={`relative w-1.5 h-1.5 rounded-full ${palette.dot}`} />
    </span>
  );
});

/**
 * Understated 44-48px ambient Pod emblem framing an icon in empty states.
 */
export const ScalePodsEmptyEmblem = React.memo(function ScalePodsEmptyEmblem({
  icon,
  size = 48,
  className = '',
}: {
  icon?: React.ReactNode;
  size?: number;
  className?: string;
}) {
  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 mx-auto ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <ScalePodsOrbitalLoader
        size={size}
        mode="ambient"
        className="text-zinc-700/75"
      />
      {icon && (
        <div className="absolute inset-0 flex items-center justify-center text-zinc-300">
          {icon}
        </div>
      )}
    </div>
  );
});

const NEURAL_MID_DOTS = getRingDots(6, 13.5, 2.3, 30, 30);
const NEURAL_OUTER_DOTS = getRingDots(10, 21.5, 1.9, 30, 30);

/**
 * Pure-CSS Neural Triage & AI Drafting pulse wave (ported from Showcase Card 2 without blur/RAF).
 * Conveys staged AI inference (classify / draft / think) using `#3B82F6` -> `#10B981` dot choreography.
 */
export const ScalePodsNeuralPulse = React.memo(function ScalePodsNeuralPulse({
  size = 36,
  label,
  className = '',
}: {
  size?: IconSize;
  label?: string;
  className?: string;
}) {
  const px = resolveSize(size, 36);

  return (
    <div className={`inline-flex flex-col items-center justify-center gap-2 shrink-0 ${className}`}>
      <svg
        width={px}
        height={px}
        viewBox="0 0 60 60"
        fill="currentColor"
        role={label ? 'img' : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        className="shrink-0"
      >
        <circle
          cx={30}
          cy={30}
          r={13.5}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.1}
          strokeOpacity={0.16}
        />
        <circle
          cx={30}
          cy={30}
          r={21.5}
          fill="none"
          stroke="currentColor"
          strokeWidth={1}
          strokeOpacity={0.1}
        />
        <circle
          cx={30}
          cy={30}
          r={5.4}
          className="sp-breathe-core text-blue-400"
          style={{ animationDuration: '1.35s' }}
        />
        {NEURAL_MID_DOTS.map((d, i) => (
          <circle
            key={`nm-${i}`}
            cx={d.x}
            cy={d.y}
            r={d.r}
            className="sp-micro-pulse-dot text-blue-400"
            style={{
              animationDuration: '1.35s',
              animationDelay: `${(0.14 + i * 0.09).toFixed(2)}s`,
            }}
          />
        ))}
        {NEURAL_OUTER_DOTS.map((d, i) => (
          <circle
            key={`no-${i}`}
            cx={d.x}
            cy={d.y}
            r={d.r}
            className="sp-micro-pulse-dot text-emerald-400"
            style={{
              animationDuration: '1.35s',
              animationDelay: `${(0.38 + i * 0.07).toFixed(2)}s`,
            }}
          />
        ))}
      </svg>
      {label && <span className="text-[11px] font-mono text-zinc-400">{label}</span>}
    </div>
  );
});

export type VerificationDotStatus = 'idle' | 'valid' | 'catch' | 'dnc';

const VERIFY_COLORS: Record<VerificationDotStatus, string> = {
  idle: 'currentColor',
  valid: '#10b981',
  catch: '#f59e0b',
  dnc: '#f43f5e',
};

const VERIFY_RING_DOTS = [...getRingDots(14, 22.5, 2.3), ...getRingDots(8, 14, 2.8)];

/**
 * Showcase Animation #4: Lead Verification Sweep (22-dot semantic cascade + core checkmark).
 */
export const ScalePodsVerificationSweep = React.memo(function ScalePodsVerificationSweep({
  results,
  size = 88,
  active = false,
  className = '',
}: {
  results?: VerificationDotStatus[];
  size?: IconSize;
  active?: boolean;
  className?: string;
}) {
  const px = resolveSize(size, 88);
  const [step, setStep] = React.useState(-1);

  React.useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion || active) {
      setStep(active ? -1 : VERIFY_RING_DOTS.length - 1);
      return;
    }
    setStep(-1);
    const timers = VERIFY_RING_DOTS.map((_, i) => setTimeout(() => setStep(i), i * 45));
    return () => timers.forEach(clearTimeout);
  }, [results, active]);

  const done = !active && step >= VERIFY_RING_DOTS.length - 1;

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 60 60"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {VERIFY_RING_DOTS.map((d, i) => {
        const status: VerificationDotStatus = active
          ? 'idle'
          : i <= step
          ? results?.[i] || 'valid'
          : 'idle';
        return (
          <circle
            key={i}
            cx={d.x}
            cy={d.y}
            r={d.r}
            fill={VERIFY_COLORS[status]}
            opacity={active ? 0.25 + ((i % 5) * 0.14) : status === 'idle' ? 0.2 : 1}
            className={active ? 'sp-micro-pulse-dot text-blue-400' : undefined}
            style={
              active
                ? { animationDelay: `${(i * 0.06).toFixed(2)}s` }
                : { transition: 'fill 180ms ease, opacity 180ms ease' }
            }
          />
        );
      })}
      <circle
        cx={30}
        cy={30}
        r={6.5}
        fill={done ? '#10b981' : active ? '#3b82f6' : 'currentColor'}
        style={{ transition: 'fill 250ms ease' }}
      />
      <path
        d="M 27.1 30.2 L 29.2 32.3 L 33.4 27.8"
        fill="none"
        stroke="#fff"
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={14}
        strokeDashoffset={done ? 0 : 14}
        style={{ transition: 'stroke-dashoffset 320ms cubic-bezier(0.16, 1, 0.3, 1)' }}
      />
    </svg>
  );
});

/**
 * Showcase Animation #5: Campaign Ignition (GPU canvas compress -> burst particles -> emerald live orbit).
 */
export const ScalePodsCampaignIgnition = React.memo(function ScalePodsCampaignIgnition({
  phase = 'idle',
  size = 80,
  className = '',
}: {
  phase?: 'idle' | 'igniting' | 'live';
  size?: number;
  className?: string;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const particles = Array.from({ length: 18 }, (_, idx) => {
      const a = (idx * Math.PI * 2) / 18 + (idx % 3) * 0.14;
      const spd = 22 + (idx % 5) * 14;
      return { x: 0, y: 0, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd, life: 1 };
    });

    let raf = 0;
    let t = 0;
    let prev = performance.now();

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      if (!reducedMotion) t += dt;

      ctx.clearRect(0, 0, size, size);
      const cx = size / 2;
      const scale = size / 86;
      const speed = reducedMotion ? 0 : phase === 'igniting' ? 7.2 : phase === 'live' ? 0.85 : 0.25;
      const orbitScale =
        phase === 'igniting'
          ? 0.74
          : 1 + (!reducedMotion && phase === 'live' ? Math.sin(t * 3.2) * 0.04 : 0);

      ctx.save();
      ctx.translate(cx, cx);
      ctx.fillStyle = getComputedStyle(canvas).color || '#fafafa';

      for (let i = 0; i < 14; i++) {
        const a = -t * speed * 0.72 + (i * Math.PI * 2) / 14;
        ctx.beginPath();
        ctx.arc(
          Math.cos(a) * 22.5 * orbitScale * scale,
          Math.sin(a) * 22.5 * orbitScale * scale,
          2.3 * scale,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      for (let i = 0; i < 8; i++) {
        const a = t * speed + (i * Math.PI * 2) / 8;
        ctx.beginPath();
        ctx.arc(
          Math.cos(a) * 14 * orbitScale * scale,
          Math.sin(a) * 14 * orbitScale * scale,
          2.8 * scale,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }

      if (phase === 'igniting' && !reducedMotion) {
        ctx.fillStyle = '#3b82f6';
        for (const p of particles) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.life = (p.life - dt * 1.4 + 1) % 1;
          if (Math.hypot(p.x, p.y) > 42 * scale) {
            p.x = 0;
            p.y = 0;
          }
          ctx.globalAlpha = Math.max(0.1, p.life);
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.5 * scale, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      ctx.fillStyle = phase === 'live' ? '#10b981' : '#3b82f6';
      ctx.beginPath();
      ctx.arc(0, 0, 6.5 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (!reducedMotion) {
        raf = requestAnimationFrame(drawFrame);
      }
    };

    raf = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(raf);
  }, [phase, size]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`text-zinc-100 shrink-0 ${className}`}
      style={{ width: size, height: size }}
    />
  );
});

const HEALTH_INNER_ANGLES = Array.from({ length: 8 }, (_, i) => (((i * 360) / 8 - 90) * Math.PI) / 180);
const HEALTH_OUTER_ANGLES = Array.from({ length: 14 }, (_, i) => (((i * 360) / 14 - 90) * Math.PI) / 180);

/**
 * Showcase Animation #8: Deliverability Health Orb (turbulence & color synced to 0-100 score).
 */
export const ScalePodsHealthOrb = React.memo(function ScalePodsHealthOrb({
  score = 98,
  size = 76,
  className = '',
}: {
  score?: number;
  size?: number;
  className?: string;
}) {
  const svgRef = React.useRef<SVGSVGElement | null>(null);
  const clamped = Math.max(0, Math.min(100, Number.isFinite(score) ? score : 98));
  const color = clamped >= 85 ? '#10b981' : clamped >= 60 ? '#f59e0b' : '#f43f5e';

  React.useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const svg = svgRef.current;
    if (!svg) return;

    const applyPositions = (t: number) => {
      const turb = Math.max(0, (100 - clamped) / 75);
      svg.querySelectorAll<SVGCircleElement>('[data-in]').forEach((el, i) => {
        const o = 14 + Math.sin(t + i * (0.7 + turb * 1.6)) * (0.6 + turb * 1.8);
        el.setAttribute('cx', (30 + o * Math.cos(HEALTH_INNER_ANGLES[i] + t * 0.08)).toFixed(2));
        el.setAttribute('cy', (30 + o * Math.sin(HEALTH_INNER_ANGLES[i] + t * 0.08)).toFixed(2));
      });
      svg.querySelectorAll<SVGCircleElement>('[data-out]').forEach((el, i) => {
        const o = 22.5 + Math.sin(t - 0.8 + i * (0.45 + turb * 1.9)) * (0.8 + turb * 2.4);
        el.setAttribute('cx', (30 + o * Math.cos(HEALTH_OUTER_ANGLES[i] - t * 0.05)).toFixed(2));
        el.setAttribute('cy', (30 + o * Math.sin(HEALTH_OUTER_ANGLES[i] - t * 0.05)).toFixed(2));
      });
    };

    if (reducedMotion) {
      applyPositions(0);
      return;
    }

    let raf = 0;
    let t = 0;
    let prev = performance.now();
    const loop = (now: number) => {
      const turb = Math.max(0, (100 - clamped) / 75);
      t += ((now - prev) / 1000) * (1.6 + turb * 5.2);
      prev = now;
      applyPositions(t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [clamped]);

  return (
    <svg
      ref={svgRef}
      width={size}
      height={size}
      viewBox="0 0 60 60"
      fill={color}
      aria-label={`Deliverability health orb score ${Math.round(clamped)} out of 100`}
      role="img"
      className={`shrink-0 ${className}`}
    >
      {HEALTH_OUTER_ANGLES.map((_, i) => (
        <circle key={`ho-${i}`} data-out={i} cx={30} cy={30} r={2.3} opacity={0.85} />
      ))}
      {HEALTH_INNER_ANGLES.map((_, i) => (
        <circle key={`hi-${i}`} data-in={i} cx={30} cy={30} r={2.8} opacity={0.95} />
      ))}
      <circle cx={30} cy={30} r={6.5} />
    </svg>
  );
});

const HERO_RING = (n: number, o: number, r: number, spread: number) =>
  Array.from({ length: n }, (_, i) => {
    const rad = (((i * 360) / n - 90) * Math.PI) / 180;
    return {
      x: +(30 + o * Math.cos(rad)).toFixed(2),
      y: +(30 + o * Math.sin(rad)).toFixed(2),
      r,
      dx: +(Math.cos(rad + 0.5) * spread).toFixed(1),
      dy: +(Math.sin(rad + 0.5) * spread).toFixed(1),
      delay: +(0.08 + i * 0.022).toFixed(3),
    };
  });

const HERO_NODES = [
  { x: 30, y: 30, r: 6.5, dx: 0, dy: -40, delay: 0.04 },
  ...HERO_RING(8, 14, 2.8, 44),
  ...HERO_RING(14, 22.5, 2.3, 66),
];

/**
 * Showcase Animation #6: ScalePods Morph (23-dot convergence into the live ScalePods wordmark).
 */
export const ScalePodsHeroReveal = React.memo(function ScalePodsHeroReveal({
  replayKey = 0,
  sizeClass = 'text-2xl sm:text-3xl',
  iconSizeClass = 'w-7 h-7 sm:w-8 sm:h-8',
  className = '',
}: {
  replayKey?: number;
  sizeClass?: string;
  iconSizeClass?: string;
  className?: string;
}) {
  const [assembled, setAssembled] = React.useState(false);

  React.useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      setAssembled(true);
      return;
    }
    setAssembled(false);
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setAssembled(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [replayKey]);

  return (
    <div
      className={`inline-flex items-center font-extrabold tracking-[-0.04em] text-white ${sizeClass} ${className}`}
      aria-label="ScalePods"
    >
      <span
        style={{
          opacity: assembled ? 1 : 0,
          transform: assembled ? 'none' : 'translateX(-14px)',
          transition: 'transform 680ms cubic-bezier(0.16, 1, 0.3, 1) 240ms, opacity 450ms ease 240ms',
        }}
      >
        ScaleP
      </span>
      <svg
        className={`${iconSizeClass} overflow-visible mx-0.5 mt-0.5 text-blue-400 shrink-0`}
        viewBox="0 0 60 60"
        fill="currentColor"
        aria-hidden="true"
      >
        {HERO_NODES.map((n, i) => (
          <circle
            key={i}
            cx={n.x}
            cy={n.y}
            r={n.r}
            style={{
              opacity: assembled ? 1 : 0,
              transform: assembled
                ? 'translate(0px, 0px) scale(1)'
                : `translate(${n.dx}px, ${n.dy}px) scale(0.4)`,
              transformBox: 'fill-box',
              transformOrigin: 'center',
              transition: `transform 700ms cubic-bezier(0.16, 1, 0.3, 1) ${n.delay}s, opacity 420ms ease ${n.delay}s`,
            }}
          />
        ))}
      </svg>
      <span
        style={{
          opacity: assembled ? 1 : 0,
          transform: assembled ? 'none' : 'translateX(14px)',
          transition: 'transform 680ms cubic-bezier(0.16, 1, 0.3, 1) 240ms, opacity 450ms ease 240ms',
        }}
      >
        ds
      </span>
    </div>
  );
});
