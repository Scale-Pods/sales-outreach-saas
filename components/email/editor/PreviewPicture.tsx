'use client';

/** A picture in a preview, with its description shown instead when it can't be loaded here. */
import React, { useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { editorImageSrc } from '@/lib/email/email-image-url';

export function PreviewPicture({ url, label, className = 'max-w-full max-h-64 rounded-md' }: { url: string; label: string; className?: string }) {
  const [failed, setFailed] = useState('');
  if (!url || failed === url) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 mx-0.5 rounded-md bg-surface-2 border border-line text-xs text-fg-2 align-middle">
        <ImageIcon className="w-3.5 h-3.5 text-brand shrink-0" />
        <span>Picture: {label}</span>
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={editorImageSrc(url)} alt={label} onError={() => setFailed(url)} className={className} />;
}
