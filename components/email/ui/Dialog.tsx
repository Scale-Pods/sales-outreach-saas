'use client';

import React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  children,
  className = '',
  showCloseButton = true,
  onClose,
}: {
  children: React.ReactNode;
  className?: string;
  showCloseButton?: boolean;
  onClose?: () => void;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-[2px] animate-popover-enter" />
      <DialogPrimitive.Content
        className={`fixed left-1/2 top-1/2 z-[95] -translate-x-1/2 -translate-y-1/2 w-[calc(100vw-2rem)] max-h-[85vh] flex flex-col overflow-hidden rounded-xl bg-[#101013] border border-white/[0.08] shadow-2xl focus:outline-none ${className}`}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            onClick={onClose}
            aria-label="Close modal"
            className="absolute right-4 top-4 p-1 rounded-md text-zinc-400 hover:text-white hover:bg-[#16161A] transition-colors"
          >
            <X className="w-4 h-4" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`px-6 py-4 border-b border-white/[0.08] shrink-0 ${className}`}>
      {children}
    </div>
  );
}

export function DialogTitle({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <DialogPrimitive.Title className={`text-sm font-semibold text-white tracking-tight ${className}`}>
      {children}
    </DialogPrimitive.Title>
  );
}

export function DialogDescription({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <DialogPrimitive.Description className={`text-xs text-zinc-400 mt-1 ${className}`}>
      {children}
    </DialogPrimitive.Description>
  );
}

export function DialogFooter({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`px-6 py-3.5 border-t border-white/[0.08] bg-[#09090B]/60 flex items-center justify-end gap-2.5 shrink-0 ${className}`}>
      {children}
    </div>
  );
}
