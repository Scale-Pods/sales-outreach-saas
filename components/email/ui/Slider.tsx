'use client';

import React, { useRef, useCallback } from 'react';

export interface SliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onValueChange: (val: number) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * Custom accessible Slider component replacing raw native <input type="range">.
 */
export function Slider({
  value,
  min = 0,
  max = 100,
  step = 1,
  onValueChange,
  disabled = false,
  className = '',
}: SliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);

  const clampedValue = Math.min(max, Math.max(min, value));
  const percent = max > min ? ((clampedValue - min) / (max - min)) * 100 : 0;

  const computeFromClientX = useCallback(
    (clientX: number) => {
      if (!trackRef.current || disabled) return;
      const rect = trackRef.current.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const raw = min + ratio * (max - min);
      const stepped = Math.round(raw / step) * step;
      // Avoid float precision drift like 0.8500000000000001
      const decimals = (step.toString().split('.')[1] || '').length;
      const fixed = Number(Math.min(max, Math.max(min, stepped)).toFixed(decimals));
      onValueChange(fixed);
    },
    [disabled, max, min, onValueChange, step]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    computeFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.buttons !== 1) return;
    computeFromClientX(e.clientX);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      const decimals = (step.toString().split('.')[1] || '').length;
      onValueChange(Number(Math.min(max, clampedValue + step).toFixed(decimals)));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      const decimals = (step.toString().split('.')[1] || '').length;
      onValueChange(Number(Math.max(min, clampedValue - step).toFixed(decimals)));
    }
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={clampedValue}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onKeyDown={handleKeyDown}
      className={`relative h-5 flex items-center select-none touch-none focus:outline-none group ${
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
      } ${className}`}
    >
      <div className="w-full h-1.5 rounded-full bg-[#18181B] border border-[#27272A] overflow-hidden">
        <div
          className="h-full bg-[#2563EB] transition-all duration-75"
          style={{ width: `${percent}%` }}
        />
      </div>
      <div
        className="absolute w-3.5 h-3.5 rounded-full bg-white border-2 border-[#2563EB] shadow-sm -translate-x-1/2 transition-transform group-focus-visible:ring-2 group-focus-visible:ring-blue-500/60 group-hover:scale-110"
        style={{ left: `${percent}%` }}
      />
    </div>
  );
}
