'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Braces, Clock, Search } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/email/ui/Popover';
import { ScalePodsTooltip } from '@/components/email/ui/Tooltip';
import { Switch } from '@/components/ui/switch';
import {
  formatVariableToken,
  pushRecentVariable,
  readRecentVariables,
  STATIC_VARIABLE_CATALOG,
  usePopoverFocusRestore,
  VariableCatalogEntry,
} from './editor-utils';

export interface VariablesPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customVariableKeys?: string[];
  includeSpecial?: boolean;
  triggerTabIndex?: number;
  onTriggerKeyDown?: React.KeyboardEventHandler<HTMLButtonElement>;
  compact?: boolean;
  iconOnly?: boolean;
  tooltipText?: string;
  onInsert: (token: string, variableKey: string) => void;
  onCancelFocusRestore: () => void;
}

const GROUP_LABELS: Record<VariableCatalogEntry['group'], string> = {
  lead: 'Lead Fields',
  sender: 'Sender Fields',
  custom: 'Custom Fields',
  special: 'Compliance / Special',
};

export function VariablesPopover({
  open,
  onOpenChange,
  customVariableKeys = [],
  includeSpecial = true,
  triggerTabIndex,
  onTriggerKeyDown,
  compact = false,
  iconOnly = false,
  tooltipText = 'Insert personalization variable',
  onInsert,
  onCancelFocusRestore,
}: VariablesPopoverProps) {
  const [query, setQuery] = useState('');
  const [withFallback, setWithFallback] = useState(false);
  const [customFallback, setCustomFallback] = useState('');
  const [recentKeys, setRecentKeys] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const { closeAndRestoreField, markActionInsert, popoverFocusProps } = usePopoverFocusRestore(
    open,
    onOpenChange,
    onCancelFocusRestore
  );

  const fullCatalog = useMemo<VariableCatalogEntry[]>(() => {
    const base = includeSpecial
      ? STATIC_VARIABLE_CATALOG
      : STATIC_VARIABLE_CATALOG.filter((item) => item.group !== 'special');

    const seenKeys = new Set(base.map((b) => b.key.toLowerCase()));
    const customEntries: VariableCatalogEntry[] = [];
    for (const rawKey of customVariableKeys) {
      const clean = String(rawKey || '').trim();
      if (!clean || seenKeys.has(clean.toLowerCase())) continue;
      seenKeys.add(clean.toLowerCase());
      customEntries.push({
        key: clean,
        label: clean.replace(/_/g, ' '),
        group: 'custom',
        example: `Sample ${clean}`,
        defaultFallback: '',
      });
    }
    return [...base, ...customEntries];
  }, [customVariableKeys, includeSpecial]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return fullCatalog;
    return fullCatalog.filter(
      (item) =>
        item.key.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.example.toLowerCase().includes(q)
    );
  }, [fullCatalog, query]);

  const groupedSections = useMemo(() => {
    const order: VariableCatalogEntry['group'][] = ['lead', 'sender', 'custom', 'special'];
    return order
      .map((grp) => ({
        group: grp,
        label: GROUP_LABELS[grp],
        items: filteredItems.filter((it) => it.group === grp),
      }))
      .filter((s) => s.items.length > 0);
  }, [filteredItems]);

  const visibleRecentEntries = useMemo(() => {
    const byKey = new Map(fullCatalog.map((entry) => [entry.key, entry]));
    return recentKeys
      .map((k) => byKey.get(k))
      .filter((e): e is VariableCatalogEntry => Boolean(e));
  }, [fullCatalog, recentKeys]);

  useEffect(() => {
    if (!open) return;
    setRecentKeys(readRecentVariables());
    setQuery('');
    setActiveIndex(0);
    const raf = requestAnimationFrame(() => {
      searchRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  const insertEntry = (entry: VariableCatalogEntry) => {
    const fallbackToUse = withFallback
      ? customFallback.trim() || entry.defaultFallback || 'there'
      : null;
    const token = formatVariableToken(entry.key, fallbackToUse);
    setRecentKeys(pushRecentVariable(entry.key));
    markActionInsert();
    onOpenChange(false);
    onInsert(token, entry.key);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeAndRestoreField();
      return;
    }
    if (filteredItems.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filteredItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
    } else if (e.key === 'Enter' && document.activeElement === searchRef.current) {
      e.preventDefault();
      const target = filteredItems[activeIndex] || filteredItems[0];
      if (target) insertEntry(target);
    }
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <ScalePodsTooltip content={tooltipText}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-toolbar-item="true"
            tabIndex={triggerTabIndex}
            onKeyDown={onTriggerKeyDown}
            aria-label={tooltipText}
            className="inline-flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-transparent hover:bg-tint/[0.06] text-xs font-medium text-fg-2 hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand"
          >
            <Braces className="w-3.5 h-3.5 text-brand shrink-0" />
            {!compact && !iconOnly && <span className="hidden lg:inline">Variables</span>}
          </button>
        </PopoverTrigger>
      </ScalePodsTooltip>

      <PopoverContent
        align="end"
        sideOffset={6}
        onKeyDown={handleKeyDown}
        {...popoverFocusProps}
        className="w-80 p-3 bg-surface text-fg border border-line shadow-2xl space-y-2.5"
      >
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Search variables..."
            aria-label="Search variables"
            className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-canvas border border-line text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
          />
        </div>

        {/* Insert with fallback syntax toggle */}
        <div className="rounded-lg bg-canvas border border-line p-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="var-fallback-switch"
              className="text-[11px] font-medium text-fg cursor-pointer"
            >
              Insert with fallback
            </label>
            <Switch
              id="var-fallback-switch"
              checked={withFallback}
              onCheckedChange={setWithFallback}
              aria-checked={withFallback}
            />
          </div>
          {withFallback && (
            <input
              type="text"
              value={customFallback}
              onChange={(e) => setCustomFallback(e.target.value)}
              placeholder='Default fallback (e.g. "there")'
              aria-label="Fallback value"
              className="w-full h-7 px-2 rounded bg-surface border border-line text-[11px] text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand"
            />
          )}
        </div>

        {/* Recently used */}
        {!query.trim() && visibleRecentEntries.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-fg-3">
              <Clock className="w-3 h-3" />
              <span>Recently used</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {visibleRecentEntries.map((entry) => (
                <button
                  key={`recent-${entry.key}`}
                  type="button"
                  onClick={() => insertEntry(entry)}
                  className="px-2 py-0.5 rounded-md bg-surface-2 hover:bg-brand/15 border border-line hover:border-brand/40 text-[11px] font-mono text-brand transition-colors"
                >
                  {`{{${entry.key}}}`}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Grouped catalog */}
        <div className="max-h-56 overflow-y-auto pr-0.5 space-y-2.5">
          {groupedSections.length === 0 ? (
            <p className="text-xs text-fg-3 py-3 text-center">No matching variables.</p>
          ) : (
            groupedSections.map((sec) => (
              <div key={sec.group} className="space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-fg-3 px-1">
                  {sec.label}
                </div>
                <div className="space-y-0.5">
                  {sec.items.map((item) => {
                    const flatIdx = filteredItems.findIndex((f) => f.key === item.key);
                    const isFocused = flatIdx === activeIndex;
                    const tokenPreview = formatVariableToken(
                      item.key,
                      withFallback ? customFallback.trim() || item.defaultFallback || 'there' : null
                    );
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => insertEntry(item)}
                        onMouseEnter={() => setActiveIndex(flatIdx)}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-left transition-colors ${
                          isFocused
                            ? 'bg-brand/15 border border-transparent'
                            : 'hover:bg-tint/[0.06] border border-transparent'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-mono text-brand truncate">
                            {tokenPreview}
                          </div>
                          <div className="text-[10px] text-fg-3 truncate">{item.label}</div>
                        </div>
                        <span className="text-[10px] text-fg-3 shrink-0 max-w-[100px] truncate">
                          {item.example}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
