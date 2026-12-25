'use client';

import React, { useEffect, useState } from 'react';
import { Download, Forward, Paperclip, X } from 'lucide-react';
import { toast } from 'sonner';
import { Checkbox, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/email/ui';
import { MAX_ATTACHMENT_COUNT, MAX_ATTACHMENT_TOTAL_BYTES } from '@/lib/email/mail-extras';

export type PickedFile = { name: string; type: string; size: number; data: string };

export type ComposerExtras = { cc: string; bcc: string; showCc: boolean; files: PickedFile[] };

export const EMPTY_EXTRAS: ComposerExtras = { cc: '', bcc: '', showCc: false, files: [] };

const fieldClass =
  'w-full px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand';

export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** A paperclip button that adds files, within the size limit. */
export function AttachButton({ files, onChange }: { files: PickedFile[]; onChange: (files: PickedFile[]) => void }) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    const picked = Array.from(list);
    const total = files.reduce((n, f) => n + f.size, 0) + picked.reduce((n, f) => n + f.size, 0);
    if (total > MAX_ATTACHMENT_TOTAL_BYTES || files.length + picked.length > MAX_ATTACHMENT_COUNT) {
      toast.error(`Attach up to ${MAX_ATTACHMENT_COUNT} files, 3 MB in total.`);
      return;
    }
    if (picked.some((f) => f.size === 0)) {
      toast.error('One of those files is empty.');
      return;
    }
    try {
      const read = await Promise.all(
        picked.map(async (f) => ({ name: f.name, type: f.type, size: f.size, data: await toBase64(f) }))
      );
      onChange([...files, ...read]);
    } catch {
      toast.error("Couldn't read that file.");
    }
  };
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        aria-label="Attach files"
        title="Attach files (3 MB in total)"
        className="p-1.5 rounded-lg border border-tint/[0.08] bg-surface-2 hover:border-tint/[0.16] text-fg-2 hover:text-fg"
      >
        <Paperclip className="w-3.5 h-3.5" />
      </button>
    </>
  );
}

export function FileChips({ files, onChange }: { files: PickedFile[]; onChange: (files: PickedFile[]) => void }) {
  if (files.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {files.map((f, i) => (
        <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1.5 max-w-full px-2 py-1 rounded-md bg-surface-2 border border-line text-[11px] text-fg-2">
          <span className="truncate max-w-[180px]">{f.name}</span>
          <span className="text-fg-3">{formatBytes(f.size)}</span>
          <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, n) => n !== i))} className="text-fg-3 hover:text-danger">
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}
    </div>
  );
}

export function CopyFields({ extras, onChange }: { extras: ComposerExtras; onChange: (patch: Partial<ComposerExtras>) => void }) {
  return (
    <div className="space-y-1.5">
      <label className="flex items-center gap-2 text-[11px] text-fg-3">
        <span className="w-7 shrink-0">Cc</span>
        <input value={extras.cc} onChange={(e) => onChange({ cc: e.target.value })} placeholder="name@company.com, another@company.com" className={fieldClass} />
      </label>
      <label className="flex items-center gap-2 text-[11px] text-fg-3">
        <span className="w-7 shrink-0">Bcc</span>
        <input value={extras.bcc} onChange={(e) => onChange({ bcc: e.target.value })} placeholder="Hidden from everyone else" className={fieldClass} />
      </label>
    </div>
  );
}

type OriginalInfo = {
  cc: string[];
  replyAll: string[];
  attachments: Array<{ index: number; name: string; type: string; size: number }>;
};

const originalCache = new Map<string, Promise<OriginalInfo>>();

/** Who else was on a received email and its files; read from the mailbox once per page visit. */
export function loadOriginal(messageId: string): Promise<OriginalInfo> {
  let p = originalCache.get(messageId);
  if (!p) {
    p = fetch(`/api/email/unibox/messages/${messageId}/original`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) throw new Error(d.error || "Couldn't read this email from the mailbox.");
        return { cc: d.cc || [], replyAll: d.replyAll || [], attachments: d.attachments || [] };
      });
    p.catch(() => originalCache.delete(messageId));
    originalCache.set(messageId, p);
  }
  return p;
}

/** Under a received email: who was copied, and its files to download. */
export function MessageFiles({ messageId, auto }: { messageId: string; auto: boolean }) {
  const [wanted, setWanted] = useState(auto);
  const [info, setInfo] = useState<OriginalInfo | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    setError('');
    loadOriginal(messageId)
      .then((d) => live && setInfo(d))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [messageId, wanted]);

  if (!wanted) {
    return (
      <button type="button" onClick={() => setWanted(true)} className="mt-2 text-[11px] text-fg-3 hover:text-brand">
        Show files and copied people
      </button>
    );
  }
  if (error) return auto ? null : <p className="mt-2 text-[11px] text-fg-3">{error}</p>;
  if (!info) return auto ? null : <p className="mt-2 text-[11px] text-fg-3">Reading the mailbox...</p>;
  if (info.cc.length === 0 && info.attachments.length === 0) {
    return auto ? null : <p className="mt-2 text-[11px] text-fg-3">No files or copied people on this email.</p>;
  }
  return (
    <div className="mt-3 pt-2 border-t border-line space-y-1.5">
      {info.cc.length > 0 && <p className="text-[11px] text-fg-3 break-all">Cc: {info.cc.join(', ')}</p>}
      {info.attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {info.attachments.map((a) => (
            <a
              key={a.index}
              href={`/api/email/unibox/messages/${messageId}/attachments/${a.index}`}
              download={a.name}
              className="inline-flex items-center gap-1.5 max-w-full px-2 py-1 rounded-md bg-surface-2 border border-line text-[11px] text-fg-2 hover:text-brand"
            >
              <Download className="w-3 h-3 shrink-0" />
              <span className="truncate max-w-[220px]">{a.name}</span>
              <span className="text-fg-3">{formatBytes(a.size)}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export type ForwardTarget = { threadKey: string; messageId: string; subject: string; inbound: boolean };

export function ForwardDialog({ target, onClose, onSent }: { target: ForwardTarget | null; onClose: () => void; onSent: () => void }) {
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [extras, setExtras] = useState<ComposerExtras>(EMPTY_EXTRAS);
  const [includeFiles, setIncludeFiles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setTo('');
    setNote('');
    setExtras(EMPTY_EXTRAS);
    setIncludeFiles(true);
    setError('');
  }, [target?.messageId]);

  const send = async () => {
    if (!target || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/email/unibox/threads/${encodeURIComponent(target.threadKey)}/forward`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId: target.messageId,
          to,
          cc: extras.cc,
          bcc: extras.bcc,
          note,
          includeOriginalFiles: includeFiles,
          attachments: extras.files,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "The email wasn't forwarded.");
      toast.success('Forwarded. Any answer arrives as a new conversation (set Scope to All to see it).');
      onSent();
      onClose();
    } catch (e: any) {
      setError(e?.message || "The email wasn't forwarded.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-lg bg-surface border border-tint/[0.08]">
        <DialogHeader>
          <DialogTitle className="text-sm font-semibold text-fg flex items-center gap-2">
            <Forward className="w-4 h-4 text-brand" />
            Forward email
          </DialogTitle>
          <DialogDescription className="text-xs text-fg-3 truncate">{target?.subject || '(no subject)'}</DialogDescription>
        </DialogHeader>
        <div className="px-6 py-4 space-y-2.5 overflow-y-auto">
          <label className="flex items-center gap-2 text-[11px] text-fg-3">
            <span className="w-7 shrink-0">To</span>
            <input autoFocus value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com" className={fieldClass} />
          </label>
          <CopyFields extras={extras} onChange={(patch) => setExtras((p) => ({ ...p, ...patch }))} />
          <textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a note (optional)"
            aria-label="Note"
            className={`${fieldClass} resize-y`}
          />
          <p className="text-[11px] text-fg-3">The original email is added under your note.</p>
          {target?.inbound && (
            <label className="flex items-center gap-2 text-xs text-fg-2 cursor-pointer">
              <Checkbox checked={includeFiles} onCheckedChange={setIncludeFiles} ariaLabel="Include the original files" />
              Include the files that came with it
            </label>
          )}
          <FileChips files={extras.files} onChange={(files) => setExtras((p) => ({ ...p, files }))} />
          {error && <p className="text-xs text-danger">{error}</p>}
          <div className="flex items-center justify-between gap-2 pt-1">
            <AttachButton files={extras.files} onChange={(files) => setExtras((p) => ({ ...p, files }))} />
            <button
              type="button"
              onClick={send}
              disabled={busy || !to.trim()}
              className="px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-semibold disabled:opacity-50"
            >
              {busy ? 'Forwarding...' : 'Forward'}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
