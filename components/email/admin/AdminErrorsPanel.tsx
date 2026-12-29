'use client';

import React, { useState } from 'react';
import { Check, CheckCircle2, ChevronDown, ChevronRight, Copy, Loader2, RotateCcw } from 'lucide-react';
import { InfoDot } from '@/components/whatsapp/hint';
import { PagedItems } from '@/components/ui/pager';
import { isResolvedError } from '@/lib/email/admin/error-resolution';

export function formatTs(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/** Errors and crashes of one workspace, used by the email and WhatsApp views. */
export function AdminErrorsPanel({
  events: allErrorEvents,
  resolving,
  onResolve,
}: {
  events: Array<Record<string, any>>;
  resolving: boolean;
  onResolve: (ids: string[], resolved: boolean) => void;
}) {
  const [openErrorId, setOpenErrorId] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const openErrorEvents = allErrorEvents.filter((ev) => !isResolvedError(ev as any));
  const errorEvents = showResolved ? allErrorEvents : openErrorEvents;

  return (
    <div className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <h2 className="text-xs font-semibold text-fg truncate">
          Errors and crashes ({openErrorEvents.length} open
          {allErrorEvents.length > openErrorEvents.length ? `, ${allErrorEvents.length - openErrorEvents.length} resolved` : ''})
        </h2>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-fg-3 cursor-pointer">
            <input
              type="checkbox"
              checked={showResolved}
              onChange={(e) => setShowResolved(e.target.checked)}
            />
            Show resolved
          </label>
          <button
            type="button"
            disabled={resolving || openErrorEvents.length === 0}
            onClick={() => onResolve(openErrorEvents.map((ev) => String(ev.id)), true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] font-medium text-fg disabled:opacity-50"
          >
            {resolving ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
            Mark all open resolved
          </button>
        </div>
      </div>
      <p className="text-[11px] text-fg-3">
        Click a row for the full message, stack and details. Chunk and short-name &quot;is not a function&quot; errors
        usually come from a tab left open across a deploy; the app now reloads once by itself for those.
      </p>
      {errorEvents.length === 0 ? (
        <div className="py-8 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">
          {allErrorEvents.length === 0 ? 'No error events recorded for this workspace.' : 'No open errors. Tick Show resolved to see the rest.'}
        </div>
      ) : (
        <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                <th className="py-2 px-3 w-6"></th>
                <th className="py-2 px-3">Time</th>
                <th className="py-2 px-3">Source</th>
                <th className="py-2 px-3">Route<InfoDot label="Route">The page or server address where it happened.</InfoDot></th>
                <th className="py-2 px-3">Code<InfoDot label="Code">The web status number and the app's short name for the error.</InfoDot></th>
                <th className="py-2 px-3">Message</th>
                <th className="py-2 px-3 text-right">Action<InfoDot label="Action">Resolve hides an error from the open list. It does not fix the cause.</InfoDot></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-tint/[0.06]">
              {<PagedItems size={15} cols={7}>{errorEvents.map((ev) => {
                const evId = String(ev.id);
                const open = openErrorId === evId;
                const resolved = isResolvedError(ev as any);
                const meta = (ev.metadata || {}) as Record<string, any>;
                return (
                  <React.Fragment key={evId}>
                    <tr
                      className={`cursor-pointer hover:bg-tint/[0.03] ${resolved ? 'opacity-60' : ''}`}
                      onClick={() => setOpenErrorId(open ? null : evId)}
                    >
                      <td className="py-2 px-3 text-fg-3">
                        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                      </td>
                      <td className="py-2 px-3 tabular-nums whitespace-nowrap text-fg-3">
                        {formatTs(ev.created_at)}
                      </td>
                      <td className="py-2 px-3 font-mono whitespace-nowrap">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border ${
                            ev.source === 'client'
                              ? 'bg-purple-500/10 text-violet2 border-purple-500/20'
                              : ev.source === 'worker'
                              ? 'bg-warning/10 text-warning border-warning/20'
                              : 'bg-danger/10 text-danger border-danger/20'
                          }`}
                        >
                          {ev.source}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono text-fg-2 max-w-[180px] truncate" title={ev.route || ''}>
                        {ev.route || '—'}
                      </td>
                      <td className="py-2 px-3 font-mono whitespace-nowrap text-fg-2 tabular-nums">
                        {ev.status_code || '—'} {ev.error_code || ''}
                      </td>
                      <td className={`py-2 px-3 max-w-[260px] truncate ${resolved ? 'text-fg-3 line-through' : 'text-danger'}`} title={ev.message || ''}>
                        {ev.message}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={resolving}
                          onClick={(e) => {
                            e.stopPropagation();
                            onResolve([evId], !resolved);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-[11px] text-fg disabled:opacity-50"
                        >
                          {resolved ? <RotateCcw className="w-3 h-3" /> : <Check className="w-3 h-3" />}
                          {resolved ? 'Reopen' : 'Resolve'}
                        </button>
                      </td>
                    </tr>
                    {open && (
                      <tr className="bg-canvas/40">
                        <td colSpan={7} className="px-3 py-3">
                          <div className="space-y-2 text-[11px] min-w-0">
                            <div className="text-fg whitespace-pre-wrap break-words">{ev.message}</div>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-fg-3 font-mono">
                              <span>id: {evId}</span>
                              {ev.correlation_id && <span>correlation: {ev.correlation_id}</span>}
                              {ev.user_id && <span>user: {ev.user_id}</span>}
                              {meta.build_id && <span>build: {String(meta.build_id)}</span>}
                              {meta.stale_build && <span className="text-warning">old tab after deploy</span>}
                              {resolved && (
                                <span className="text-success">
                                  resolved {formatTs(meta.resolved_at)} by {String(meta.resolved_by || '')}
                                </span>
                              )}
                            </div>
                            {meta.stack && (
                              <pre className="p-2.5 rounded bg-canvas border border-tint/[0.08] font-mono text-fg-2 overflow-x-auto whitespace-pre-wrap max-h-64">
                                {String(meta.stack)}
                              </pre>
                            )}
                            {meta.component_stack && (
                              <pre className="p-2.5 rounded bg-canvas border border-tint/[0.08] font-mono text-fg-3 overflow-x-auto whitespace-pre-wrap max-h-48">
                                {String(meta.component_stack)}
                              </pre>
                            )}
                            {!meta.stack && ev.source === 'client' && (
                              <div className="text-fg-3">No stack was saved for this one. Errors from now on carry it.</div>
                            )}
                            <details>
                              <summary className="cursor-pointer text-fg-3">All details</summary>
                              <pre className="mt-1 p-2.5 rounded bg-canvas border border-tint/[0.08] font-mono text-fg-2 overflow-x-auto max-h-64">
                                {JSON.stringify(ev, null, 2)}
                              </pre>
                            </details>
                            <button
                              type="button"
                              onClick={() => navigator.clipboard?.writeText(JSON.stringify(ev, null, 2)).catch(() => {})}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-2 hover:bg-tint/[0.06] border border-tint/[0.08] text-fg"
                            >
                              <Copy className="w-3 h-3" /> Copy details
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}</PagedItems>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
