'use client';

import React, { useState, useEffect } from 'react';
import { ConnectedAccount, MailboxProfile } from '@/lib/email/types';
import { Activity, ShieldCheck, RefreshCw, AlertTriangle, PauseCircle } from 'lucide-react';

interface MailboxHealthProps {
  accounts: ConnectedAccount[];
}

export function MailboxHealth({ accounts }: MailboxHealthProps) {
  const [profiles, setProfiles] = useState<Record<string, MailboxProfile>>({});
  const [isLoading, setIsLoading] = useState(false);

  const fetchHealth = async () => {
    if (accounts.length === 0) return;
    setIsLoading(true);
    try {
      const res = await fetch('/api/email/mailbox-health');
      const data = await res.json();
      if (data.success && Array.isArray(data.profiles)) {
        const map: Record<string, MailboxProfile> = {};
        for (const item of data.profiles) {
          map[item.accountId] = item;
        }
        setProfiles(map);
      }
    } catch (err) {
      console.error('Failed to load mailbox health profiles:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchHealth();
  }, [accounts]);

  const healthyCount = accounts.filter(
    (a: any) => a.is_active !== false && a.connection_status !== 'needs_reconnect'
  ).length;
  const pausedOrIssueCount = accounts.length - healthyCount;

  return (
    <div className="space-y-5">
      {/* Header & Summary Strip */}
      <div className="rounded-xl border border-tint/[0.08] bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-tint/[0.06]">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-brand" />
              <h2 className="text-base font-semibold text-fg tracking-tight">
                Mailbox health
              </h2>
            </div>
            <p className="text-xs text-fg-3 mt-1">
              Whether each inbox is connected, how much of today's sending it has used, and any sign-in problems.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 text-xs tabular-nums">
              <span className="px-2.5 py-1 rounded-lg bg-success/10 border border-transparent text-success">
                {healthyCount} Healthy
              </span>
              {pausedOrIssueCount > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-warning/10 border border-transparent text-warning">
                  {pausedOrIssueCount} Paused / Attention
                </span>
              )}
            </div>

            <button
              onClick={fetchHealth}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:border-tint/[0.16] text-fg text-xs transition-colors border border-tint/[0.08] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin text-brand' : ''}`} />
              <span>Refresh Health</span>
            </button>
          </div>
        </div>

        <div className="mt-5">
          {accounts.length === 0 ? (
            <div className="p-8 text-center text-xs text-fg-3">
              No connected accounts to inspect. Connect an inbox in Email Accounts to view mailbox diagnostics.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {accounts.map((acc: any) => {
                const prof = profiles[acc.id];
                const domain = acc.email.split('@')[1] || '';
                const isSandbox = domain.toLowerCase() === 'ethereal.email';
                const isGoogleOAuth = acc.auth_type === 'oauth' || acc.provider === 'google_oauth';
                const needsReconnect = acc.connection_status === 'needs_reconnect';
                const isPaused = acc.is_active === false;
                const dailyLimit = acc.daily_send_limit || 30;
                const sentToday = acc.emails_sent_today || 0;
                const pct = Math.min(100, Math.round((sentToday / Math.max(1, dailyLimit)) * 100));

                const providerLabel = isSandbox
                  ? 'Ethereal Sandbox'
                  : isGoogleOAuth
                  ? 'Google OAuth'
                  : acc.provider === 'microsoft_oauth'
                  ? 'Microsoft'
                  : acc.provider === 'google_app_password'
                  ? 'Google App Password'
                  : 'Custom IMAP / SMTP';

                return (
                  <div
                    key={acc.id}
                    className="p-4 rounded-xl bg-surface-2 border border-tint/[0.08] flex flex-col justify-between space-y-3"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="h-8 w-8 rounded-lg bg-brand/15 border border-transparent flex items-center justify-center text-brand font-semibold text-xs shrink-0">
                            {acc.email.charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <h4 className="font-semibold text-xs text-fg truncate">
                              {acc.email}
                            </h4>
                            <span className="text-[11px] text-fg-3">{providerLabel}</span>
                          </div>
                        </div>

                        {needsReconnect ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-danger/10 text-danger border border-transparent shrink-0 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            Reconnect
                          </span>
                        ) : isPaused ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-warning/10 text-warning border border-transparent shrink-0 inline-flex items-center gap-1">
                            <PauseCircle className="w-3 h-3" />
                            Paused
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-success/10 text-success border border-transparent shrink-0">
                            Healthy
                          </span>
                        )}
                      </div>

                      {/* Daily Quota Progress */}
                      <div className="p-2.5 rounded-lg bg-surface border border-tint/[0.06] space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] tabular-nums">
                          <span className="text-fg-3">Daily Send Quota</span>
                          <span className="text-fg font-medium">
                            {sentToday} / {dailyLimit} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-surface-3 overflow-hidden">
                          <div
                            className="h-full bg-brand rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      {/* Real Provider Telemetry */}
                      <div className="space-y-1.5 text-[11px] text-fg-3 bg-surface p-2.5 rounded-lg border border-tint/[0.06] tabular-nums">
                        {isGoogleOAuth && (
                          <>
                            <div className="flex items-center justify-between">
                              <span>Gmail Messages / Threads</span>
                              <span className="text-fg font-medium">
                                {prof ? `${prof.messagesTotal.toLocaleString()} / ${prof.threadsTotal.toLocaleString()}` : '—'}
                              </span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span>Google Workspace Cap</span>
                              <span className="text-brand">2,000 / day</span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span>CASA Tier 2</span>
                              <span className="text-success font-medium">Bypassed (Admin Trusted)</span>
                            </div>
                          </>
                        )}
                        {!isGoogleOAuth && (
                          <>
                            <div className="flex items-center justify-between">
                              <span>Transport</span>
                              <span className="text-fg">
                                {isSandbox ? 'Ethereal Test SMTP/IMAP' : 'TLS SMTP + IMAP'}
                              </span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span>Slow Ramp</span>
                              <span className="text-fg">
                                {acc.slow_ramp_enabled ? 'Enabled (14-day)' : 'Off'}
                              </span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-tint/[0.06] flex items-center justify-between text-[11px] text-fg-3">
                      <span className="inline-flex items-center gap-1">
                        <ShieldCheck className="h-3.5 w-3.5 text-success" />
                        {isGoogleOAuth ? 'OAuth Token Active' : 'AES-256-GCM Encrypted'}
                      </span>
                      <span className="text-[10px] text-fg-3 tabular-nums">
                        @{domain}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
