'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Ban,
  Plus,
  Trash2,
  RefreshCw,
  Search,
  Globe,
  Mail,
  AlertCircle,
  CheckCircle2,
  X,
  Shield,
  HelpCircle,
} from 'lucide-react';
import { Select, InfoTooltip, ConfirmDialog } from './ui';
import type { WorkspaceRole } from '@/lib/email/workspace';

export interface BlocklistItem {
  id: string;
  workspace_id: string;
  value: string;
  type: 'email' | 'domain';
  reason: 'manual' | 'unsubscribed' | 'one_click_unsubscribe' | 'hard_bounce';
  source?: 'one_click_header' | 'body_link' | 'manual' | 'import' | null;
  campaign_id?: string | null;
  campaign_name?: string | null;
  unsubscribed_at?: string | null;
  created_at: number;
}

export function SupabaseBlocklistView({
  workspaceRole = 'member',
}: {
  workspaceRole?: WorkspaceRole;
} = {}) {
  const canDeleteBlocklist = workspaceRole === 'owner' || workspaceRole === 'admin';
  const [items, setItems] = useState<BlocklistItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; value: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'domain' | 'email'>('all');

  // Add form state
  const [formValue, setFormValue] = useState('');
  const [formType, setFormType] = useState<'domain' | 'email'>('domain');
  const [formReason, setFormReason] = useState<'manual' | 'unsubscribed' | 'hard_bounce'>('manual');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  };

  const fetchItems = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/email/blocklist');
      const data = await res.json();
      if (data.success && Array.isArray(data.items)) {
        setItems(data.items);
      } else {
        showToast('error', data.error || 'Failed to fetch blocklist');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error loading blocklist');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  // Auto-detect type when typing
  const handleValueChange = (val: string) => {
    setFormValue(val);
    const cleaned = val.trim();
    if (cleaned.includes('@')) {
      setFormType('email');
    } else if (cleaned.includes('.')) {
      setFormType('domain');
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanVal = formValue.trim().toLowerCase().replace(/^@/, '');
    if (!cleanVal) {
      showToast('error', 'Please enter a valid email or domain');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/email/blocklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value: cleanVal,
          type: formType,
          reason: formReason,
        }),
      });

      const data = await res.json();
      if (data.success) {
        showToast('success', `Added "${cleanVal}" to Global DNC blocklist`);
        setFormValue('');
        await fetchItems();
      } else {
        showToast('error', data.error || 'Failed to add entry to blocklist');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error adding to blocklist');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = (id: string, value: string) => {
    setDeleteTarget({ id, value });
  };

  const confirmDeleteEntry = async () => {
    if (!deleteTarget) return;
    const { id, value } = deleteTarget;
    try {
      const res = await fetch(`/api/email/blocklist?id=${id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (data.success) {
        showToast('success', `Removed "${value}" from blocklist`);
        setItems((prev) => prev.filter((item) => item.id !== id));
      } else {
        showToast('error', data.error || 'Failed to delete blocklist entry');
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Network error removing from blocklist');
    }
  };

  // Filter items
  const filteredItems = items.filter((item) => {
    const matchesSearch = item.value.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesType = typeFilter === 'all' || item.type === typeFilter;
    return matchesSearch && matchesType;
  });

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Toast */}
      {toast && (
        <div
          className={`fixed top-5 right-5 z-50 p-3.5 rounded-lg border shadow-xl flex items-center gap-3 text-xs font-medium transition-all ${
            toast.type === 'success'
              ? 'bg-surface border-emerald-500/40 text-success'
              : 'bg-surface border-rose-500/40 text-danger'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-danger shrink-0" />
          )}
          <span>{toast.message}</span>
          <button onClick={() => setToast(null)} className="text-fg-3 hover:text-fg ml-2">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <Ban className="w-5 h-5 text-danger" />
            <h2 className="text-base font-semibold text-fg tracking-tight">Global Blocklist (DNC)</h2>
          </div>
          <p className="text-xs text-fg-3 mt-1">
            Global Do-Not-Contact list. Suppresses emails and domains across all outreach campaigns.
            Whenever the dispatch engine processes a lead whose email or domain matches, sending is blocked immediately.
          </p>
        </div>

        <button
          onClick={fetchItems}
          className="p-2 rounded-lg bg-surface border border-line text-fg-3 hover:text-fg hover:border-line transition-colors self-start sm:self-auto"
          title="Refresh blocklist"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-brand' : ''}`} />
        </button>
      </div>

      {/* Add New Suppression Card */}
      <div className="bg-surface border border-line rounded-xl p-4">
        <form onSubmit={handleAdd} className="space-y-3">
          <div className="text-xs font-medium text-fg r flex items-center gap-2">
            <Shield className="w-3.5 h-3.5 text-brand" />
            <span>Add Suppression Entry</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <input
                type="text"
                placeholder="e.g. competitor.com or alex@donotemail.com"
                value={formValue}
                onChange={(e) => handleValueChange(e.target.value)}
                className="w-full bg-canvas border border-line rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-blue-500 font-mono"
              />
            </div>

            <div className="sm:col-span-2">
              <Select
                value={formType}
                onValueChange={(val) => setFormType(val as any)}
                options={[
                  { value: 'domain', label: 'Domain' },
                  { value: 'email', label: 'Email Address' },
                ]}
                triggerClassName="w-full py-2 font-mono"
              />
            </div>

            <div className="sm:col-span-2">
              <Select
                value={formReason}
                onValueChange={(val) => setFormReason(val as any)}
                options={[
                  { value: 'manual', label: 'Manual Entry' },
                  { value: 'unsubscribed', label: 'Unsubscribed' },
                  { value: 'hard_bounce', label: 'Hard Bounce' },
                ]}
                triggerClassName="w-full py-2 font-mono"
              />
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={isSubmitting || !formValue.trim()}
                className="w-full py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
              >
                {isSubmitting ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>Block Value</span>
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 rounded-xl bg-surface border border-line">
        <div className="w-full sm:w-72 relative">
          <Search className="w-3.5 h-3.5 text-fg-3 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search suppressed values..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-canvas border border-line rounded-lg pl-8 pr-3 py-1.5 text-xs text-fg placeholder-fg-3 focus:outline-none focus:border-blue-500 font-mono"
          />
        </div>

        <div className="flex items-center gap-1 w-full sm:w-auto">
          {(['all', 'domain', 'email'] as const).map((type) => (
            <button
              key={type}
              onClick={() => setTypeFilter(type)}
              className={`px-3 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                typeFilter === type
                  ? 'bg-surface-3 text-fg shadow-sm'
                  : 'text-fg-3 hover:text-fg'
              }`}
            >
              {type === 'all' ? 'All Types' : `${type}s`}
            </button>
          ))}
        </div>
      </div>

      {/* Blocklist Table */}
      <div className="bg-surface border border-line rounded-xl overflow-hidden">
        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-fg-3">
            <RefreshCw className="w-5 h-5 animate-spin text-brand" />
            <span>Loading global blocklist entries...</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-16 text-center space-y-2">
            <Ban className="w-8 h-8 text-fg-4 mx-auto" />
            <h3 className="text-sm font-medium text-fg">No blocked entries</h3>
            <p className="text-xs text-fg-3 max-w-sm mx-auto">
              {searchQuery
                ? 'No blocklist entries match your search query.'
                : 'No emails or domains are currently blocked in this workspace.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-surface">
                  <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                    Value
                  </th>
                  <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                    Type
                  </th>
                  <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                    Source
                  </th>
                  <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                    Campaign
                  </th>
                  <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                    Reason
                  </th>
                  <th className="py-3 px-4 text-xs font-medium r text-fg-3">
                    Unsubscribed / Added
                  </th>
                  <th className="py-3 px-4 text-xs font-medium r text-fg-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredItems.map((item) => (
                  <tr key={item.id} className="hover:bg-surface-2 transition-colors">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        {item.type === 'domain' ? (
                          <Globe className="w-3.5 h-3.5 text-brand shrink-0" />
                        ) : (
                          <Mail className="w-3.5 h-3.5 text-violet2 shrink-0" />
                        )}
                        <span className="font-mono text-xs text-fg font-medium">
                          {item.value}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded text-[11px] font-mono uppercase bg-surface-3 text-fg-3">
                        {item.type}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-xs text-fg-2 capitalize whitespace-nowrap">
                      {(item.source || 'manual').replace(/_/g, ' ')}
                    </td>

                    <td className="py-3 px-4 text-xs text-fg-3 max-w-[180px] truncate" title={item.campaign_name || ''}>
                      {item.campaign_name || '—'}
                    </td>

                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-medium r border ${
                          item.reason === 'hard_bounce'
                            ? 'bg-danger/10 border-rose-500/30 text-danger'
                            : item.reason === 'unsubscribed' || item.reason === 'one_click_unsubscribe'
                            ? 'bg-warning/10 border-amber-500/30 text-warning'
                            : 'bg-surface border-tint/[0.16] text-fg-3'
                        }`}
                      >
                        {item.reason}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-xs text-fg-3 font-mono tabular-nums whitespace-nowrap">
                      {new Date(item.unsubscribed_at || item.created_at).toLocaleDateString()}
                    </td>

                    <td className="py-3 px-4 text-right">
                      {canDeleteBlocklist ? (
                        <button
                          onClick={() => handleDelete(item.id, item.value)}
                          className="p-1.5 rounded-lg bg-canvas border border-line text-fg-3 hover:text-danger hover:border-rose-500/30 transition-colors"
                          title="Delete entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] text-fg-3">
                          Locked
                          <InfoTooltip content="Requires Workspace Admin or Owner permission" />
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Remove Blocklist Entry?"
        description={`Removing "${deleteTarget?.value || ''}" allows campaigns to email this contact or domain again.`}
        confirmLabel="Remove Entry"
        onConfirm={confirmDeleteEntry}
      />
    </div>
  );
}
