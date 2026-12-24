'use client';

import { isTrackingDomainsEnabled } from '@/lib/email/tracking-flag';
import React, { useState, useEffect, useCallback } from 'react';
import {
  SupabaseEmailAccount,
  SupabaseEmailProvider,
  CustomTrackingDomainRecord,
  DEFAULT_CNAME_TARGET,
  WorkspaceUsageSummary,
  WorkerHeartbeatRecord,
} from '@/lib/email/types';
import {
  Mail,
  Plus,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertCircle,
  X,
  Server,
  KeyRound,
  Shield,
  Loader2,
  Check,
  Edit2,
  ShieldCheck,
  Globe,
  Activity,
  Copy,
  ExternalLink,
  HardDrive,
  Send,
  Zap,
  Info,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
} from 'lucide-react';
import { EMAIL_HELP } from '@/lib/email/help-glossary';
import { Checkbox, Select, ScalePodsTooltip, InfoTooltip, InfoHoverCard, ConfirmDialog, SkeletonBlock } from '@/components/email/ui';
import { toast } from 'sonner';
import { emitEmailSetupRefresh } from '@/lib/email/guide/guide-bus';
import {
  EMAIL_PROVIDER_PRESETS,
  resolveImapTransportSecurity,
  resolveSmtpTransportSecurity,
  type EmailProviderPreset,
} from '@/lib/email/provider-presets';
import { cachedFetchJson } from '@/lib/email/client-cache';
import { formatQuotaLimit, getQuotaProgressPercent, isUnlimitedQuota } from '@/lib/email/billing/format';
import type { WorkspaceRole } from '@/lib/email/workspace';
import {
  ScalePodsOrbitalLoader,
  ScalePodsCheckDraw,
  ScalePodsStatusBeacon,
} from '@/components/email/ui/animations';
import dynamic from 'next/dynamic';

const AccountDetailsDrawer = dynamic(
  () => import('@/components/email/AccountDetailsDrawer').then((m) => m.AccountDetailsDrawer),
  { ssr: false }
);

interface SupabaseEmailAccountsViewProps {
  onAccountListChanged?: () => void;
  workspaceRole?: WorkspaceRole;
}

export function SupabaseEmailAccountsView({
  onAccountListChanged,
  workspaceRole = 'owner',
}: SupabaseEmailAccountsViewProps) {
  const canDeleteAccount = workspaceRole === 'owner' || workspaceRole === 'admin';
  const [accounts, setAccounts] = useState<SupabaseEmailAccount[]>([]);
  const [syncScopeSupported, setSyncScopeSupported] = useState(true);
  const [effectiveRole, setEffectiveRole] = useState<WorkspaceRole>(workspaceRole);
  const [isLoading, setIsLoading] = useState(true);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [syncingAccountId, setSyncingAccountId] = useState<string | null>(null);

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<SupabaseEmailProvider>('google_oauth');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Per-inbox Signature & Sender Identity modal
  const [signatureAccount, setSignatureAccount] = useState<SupabaseEmailAccount | null>(null);
  const [senderFirstNameInput, setSenderFirstNameInput] = useState('');
  const [senderLastNameInput, setSenderLastNameInput] = useState('');
  const [signatureHtmlInput, setSignatureHtmlInput] = useState('');
  const [isSavingSignature, setIsSavingSignature] = useState(false);
  const [drawerAccount, setDrawerAccount] = useState<SupabaseEmailAccount | null>(null);

  // Form states for manual connect
  const [formEmail, setFormEmail] = useState('');
  const [formName, setFormName] = useState('');
  const [formAppPassword, setFormAppPassword] = useState('');
  const [formImapHost, setFormImapHost] = useState('');
  const [formImapPort, setFormImapPort] = useState(993);
  const [formImapUser, setFormImapUser] = useState('');
  const [formImapPass, setFormImapPass] = useState('');
  const [formSmtpHost, setFormSmtpHost] = useState('');
  const [formSmtpPort, setFormSmtpPort] = useState(465);
  const [formSmtpUser, setFormSmtpUser] = useState('');
  const [formSmtpPass, setFormSmtpPass] = useState('');
  const [formImapEnabled, setFormImapEnabled] = useState(true);
  const [formSameAsSmtp, setFormSameAsSmtp] = useState(true);
  const [formDailyLimit, setFormDailyLimit] = useState(30);
  const [showAppPassword, setShowAppPassword] = useState(false);
  const [showSmtpPassword, setShowSmtpPassword] = useState(false);
  const [showImapPassword, setShowImapPassword] = useState(false);

  // Inline editing state for daily limit
  const [editingLimitId, setEditingLimitId] = useState<string | null>(null);
  const [editingLimitVal, setEditingLimitVal] = useState<number>(30);
  const [checkingDnsId, setCheckingDnsId] = useState<string | null>(null);

  // Tracking Domains & Quotas states
  const [trackingDomains, setTrackingDomains] = useState<CustomTrackingDomainRecord[]>([]);
  const [isLoadingDomains, setIsLoadingDomains] = useState(false);
  const [newDomainInput, setNewDomainInput] = useState('');
  const [isAddingDomain, setIsAddingDomain] = useState(false);
  const [verifyingDomainId, setVerifyingDomainId] = useState<string | null>(null);

  const [usage, setUsage] = useState<WorkspaceUsageSummary | null>(null);
  const [overLimitInboxes, setOverLimitInboxes] = useState<{
    is_over_limit: boolean;
    active_count: number;
    allowed_count: number;
    paused_emails: string[];
  } | null>(null);
  const [workers, setWorkers] = useState<WorkerHeartbeatRecord[]>([]);
  const [isLoadingUsage, setIsLoadingUsage] = useState(false);
  const [copiedCname, setCopiedCname] = useState(false);

  // Inline editing for DKIM selector
  const [editingDkimId, setEditingDkimId] = useState<string | null>(null);
  const [editingDkimVal, setEditingDkimVal] = useState<string>('');

  // Google Cloud OAuth Client ID & Admin Setup Guide states
  const [gcpClientId, setGcpClientId] = useState<string>('');
  const [copiedGcpClientId, setCopiedGcpClientId] = useState(false);
  const [isGoogleAdminModalOpen, setIsGoogleAdminModalOpen] = useState(false);
  const [showAdminGuideInConnectModal, setShowAdminGuideInConnectModal] = useState(true);

  const fetchGcpConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/email/auth/google?mode=json');
      const data = await res.json();
      if (data.clientId) {
        setGcpClientId(data.clientId);
      }
    } catch (err) {
      console.error('Failed to load GCP Client ID:', err);
    }
  }, []);

  const openSignatureModal = (acc: SupabaseEmailAccount) => {
    const parts = (acc.display_name || '').trim().split(/\s+/);
    setSignatureAccount(acc);
    setSenderFirstNameInput(acc.sender_first_name || parts[0] || '');
    setSenderLastNameInput(acc.sender_last_name || parts.slice(1).join(' ') || '');
    setSignatureHtmlInput(acc.signature_html || '');
  };

  const handleSaveSignature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signatureAccount) return;
    setIsSavingSignature(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/email/email-accounts/${signatureAccount.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender_first_name: senderFirstNameInput.trim() || null,
          sender_last_name: senderLastNameInput.trim() || null,
          signature_html: signatureHtmlInput,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save signature');
      }
      setSuccessMsg(`Saved sender identity & signature for ${signatureAccount.email}`);
      setSignatureAccount(null);
      await fetchAccounts();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save signature');
    } finally {
      setIsSavingSignature(false);
    }
  };

  const handleSyncAccount = async (acc: SupabaseEmailAccount) => {
    setSyncingAccountId(acc.id);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/email/sync/replies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: acc.id, force: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) {
        setErrorMsg(data.error || 'Sync recently ran. Wait 20s and try again.');
        return;
      }
      if (!res.ok || data.success === false) {
        throw new Error(data.error || 'Sync failed');
      }
      const newCount = Number(data.newMessages ?? (Number(data.repliesFound || 0) + Number(data.bouncesFound || 0)));
      setSuccessMsg(`Synced ${acc.email} (${newCount} new message${newCount === 1 ? '' : 's'})`);
      await fetchAccounts();
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to sync ${acc.email}`);
    } finally {
      setSyncingAccountId(null);
    }
  };

  const fetchAccounts = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/email/email-accounts', { cache: 'no-store' });
      const data = await res.json();
      if (data.success) {
        const nextAccounts = data.accounts || [];
        setAccounts(nextAccounts);
        setSyncScopeSupported(data.sync_scope_supported !== false);
        if (data.workspace?.role) {
          setEffectiveRole(data.workspace.role);
        }
        setUsage((prev) =>
          prev
            ? {
                ...prev,
                inboxes: {
                  ...prev.inboxes,
                  used: nextAccounts.length,
                },
              }
            : prev
        );
      } else {
        setErrorMsg(data.error || 'Failed to load email accounts');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Network error loading email accounts');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAccounts();
    fetchGcpConfig();
  }, [fetchAccounts, fetchGcpConfig]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      if (detail.source === 'email_accounts') return;
      if (detail.scope === 'email_accounts' || detail.scope === 'all') {
        fetchAccounts();
        onAccountListChanged?.();
      }
    };
    window.addEventListener('scalepods:data-mutated', handler);
    return () => window.removeEventListener('scalepods:data-mutated', handler);
  }, [fetchAccounts, onAccountListChanged]);
  const fetchTrackingDomains = useCallback(async () => {
    setIsLoadingDomains(true);
    try {
      const res = await fetch('/api/email/tracking-domains');
      const data = await res.json();
      if (data.success) {
        setTrackingDomains(data.domains || []);
      }
    } catch (err: any) {
      console.error('Failed to load tracking domains:', err);
    } finally {
      setIsLoadingDomains(false);
    }
  }, []);

  const fetchUsageAndWorkers = useCallback(async (signal?: AbortSignal) => {
    setIsLoadingUsage(true);
    try {
      const [usageData, workersData, entData] = await Promise.all([
        cachedFetchJson('/api/email/workspace/usage', { ttlMs: 25_000, signal }),
        cachedFetchJson('/api/email/health/workers', { ttlMs: 25_000, signal }),
        cachedFetchJson('/api/email/billing/entitlements', { ttlMs: 30_000, signal }).catch(() => ({})),
      ]);
      if (usageData?.success) {
        setUsage(usageData.usage);
      }
      if (workersData?.success) {
        setWorkers(workersData.workers || []);
      }
      if (entData?.success && entData.entitlements?.over_limit_inboxes) {
        setOverLimitInboxes(entData.entitlements.over_limit_inboxes);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.error('Failed to load usage/workers:', err);
    } finally {
      setIsLoadingUsage(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchTrackingDomains();
    fetchUsageAndWorkers(controller.signal);
    return () => controller.abort();
  }, [fetchTrackingDomains, fetchUsageAndWorkers]);

  const handleAddTrackingDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDomainInput.trim()) return;
    setIsAddingDomain(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/email/tracking-domains', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: newDomainInput.trim() }),
      });
      const data = await res.json();
      if (data.success) {
        setNewDomainInput('');
        setSuccessMsg(`Added custom tracking domain: ${data.domain.domain}`);
        setTimeout(() => setSuccessMsg(null), 3000);
        fetchTrackingDomains();
      } else {
        setErrorMsg(data.error || 'Failed to add tracking domain');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error adding tracking domain');
    } finally {
      setIsAddingDomain(false);
    }
  };

  const handleVerifyTrackingDomain = async (id: string) => {
    setVerifyingDomainId(id);
    try {
      const res = await fetch(`/api/email/tracking-domains/${id}/verify`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success) {
        setSuccessMsg(
          data.verified
            ? 'CNAME verified successfully!'
            : `CNAME check failed. Ensure CNAME points to ${DEFAULT_CNAME_TARGET}`
        );
        setTimeout(() => setSuccessMsg(null), 3500);
        fetchTrackingDomains();
      } else {
        setErrorMsg(data.error || 'Verification request failed');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Verification network error');
    } finally {
      setVerifyingDomainId(null);
    }
  };

  const handleDeleteTrackingDomain = (id: string, domainName: string) => {
    setConfirmState({
      title: 'Delete Tracking Domain?',
      description: `Delete custom tracking domain "${domainName}"? Inboxes using this domain will revert to the default tracking URL.`,
      confirmLabel: 'Delete Domain',
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/email/tracking-domains/${id}`, { method: 'DELETE' });
          const data = await res.json();
          if (data.success) {
            setSuccessMsg(`Deleted tracking domain ${domainName}`);
            setTimeout(() => setSuccessMsg(null), 3000);
            fetchTrackingDomains();
            fetchAccounts();
          } else {
            setErrorMsg(data.error || 'Failed to delete tracking domain');
          }
        } catch (err: any) {
          setErrorMsg(err?.message || 'Error deleting tracking domain');
        }
      },
    });
  };

  const handleSaveDkim = async (id: string) => {
    try {
      const res = await fetch(`/api/email/email-accounts/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dkim_selector: editingDkimVal.trim() || null }),
      });
      const data = await res.json();
      if (data.success) {
        setAccounts((prev) =>
          prev.map((a) =>
            a.id === id ? { ...a, dkim_selector: editingDkimVal.trim() || undefined } : a
          )
        );
        setEditingDkimId(null);
        setSuccessMsg('DKIM selector updated.');
        setTimeout(() => setSuccessMsg(null), 3000);
      } else {
        setErrorMsg(data.error || 'Failed to update DKIM selector');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error updating DKIM selector');
    }
  };

  const handleBindTrackingDomain = async (accId: string, domainId: string | null) => {
    try {
      const res = await fetch(`/api/email/email-accounts/${accId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ custom_tracking_domain_id: domainId || null }),
      });
      const data = await res.json();
      if (data.success) {
        setAccounts((prev) =>
          prev.map((a) =>
            a.id === accId ? { ...a, custom_tracking_domain_id: domainId || null } : a
          )
        );
        setSuccessMsg('Tracking domain assigned to inbox.');
        setTimeout(() => setSuccessMsg(null), 3000);
      } else {
        setErrorMsg(data.error || 'Failed to update tracking domain');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error updating tracking domain');
    }
  };

  const handleToggleActive = async (id: string, currentStatus: boolean) => {
    try {
      const res = await fetch(`/api/email/email-accounts/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !currentStatus }),
      });
      const data = await res.json();
      if (data.success) {
        setAccounts((prev) =>
          prev.map((a) => (a.id === id ? { ...a, is_active: !currentStatus } : a))
        );
        onAccountListChanged?.();
        emitEmailSetupRefresh();
        toast.success(!currentStatus ? 'Inbox activated' : 'Inbox paused');
        window.dispatchEvent(
          new CustomEvent('scalepods:data-mutated', {
            detail: { scope: 'email_accounts', source: 'email_accounts' },
          })
        );
      } else {
        setErrorMsg(data.error || 'Failed to update account status');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update account');
    }
  };

  const handleSaveLimit = async (id: string) => {
    try {
      const res = await fetch(`/api/email/email-accounts/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ daily_send_limit: editingLimitVal }),
      });
      const data = await res.json();
      if (data.success) {
        setAccounts((prev) =>
          prev.map((a) => (a.id === id ? { ...a, daily_send_limit: editingLimitVal } : a))
        );
        setEditingLimitId(null);
        setSuccessMsg('Daily sending limit updated.');
        setTimeout(() => setSuccessMsg(null), 3000);
      } else {
        setErrorMsg(data.error || 'Failed to update daily limit');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update daily limit');
    }
  };

  const handleCheckDns = async (id: string) => {
    setCheckingDnsId(id);
    try {
      const res = await fetch(`/api/email/email-accounts/${id}/health-check`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success) {
        setAccounts((prev) =>
          prev.map((a) =>
            a.id === id
              ? { ...a, esp_type: data.esp_type, dns_health: data.dns_health }
              : a
          )
        );
        setSuccessMsg(
          `DNS check completed: SPF ${data.dns_health?.spf ? '✓' : '✗'}, DKIM ${
            data.dns_health?.dkim ? '✓' : '✗'
          }, DMARC ${data.dns_health?.dmarc ? '✓' : '✗'}`
        );
        setTimeout(() => setSuccessMsg(null), 3500);
      } else {
        setErrorMsg(data.error || 'Failed to check DNS health');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Network error running DNS check');
    } finally {
      setCheckingDnsId(null);
    }
  };

  const handleDeleteAccount = (id: string, email: string) => {
    setConfirmState({
      title: 'Disconnect Email Account?',
      description: `Are you sure you want to disconnect ${email}? This will remove it from your sending pool.`,
      confirmLabel: 'Disconnect Account',
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/email/email-accounts/${id}`, { method: 'DELETE' });
          const data = await res.json();
          if (data.success) {
            setAccounts((prev) => prev.filter((a) => a.id !== id));
            setSuccessMsg(`Disconnected ${email}`);
            setTimeout(() => setSuccessMsg(null), 3000);
            onAccountListChanged?.();
            window.dispatchEvent(
              new CustomEvent('scalepods:data-mutated', {
                detail: { scope: 'email_accounts', source: 'email_accounts' },
              })
            );
          } else {
            setErrorMsg(data.error || 'Failed to delete account');
          }
        } catch (err: any) {
          setErrorMsg(err?.message || 'Network error deleting account');
        }
      },
    });
  };

  // Connect modal submit
  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setModalError(null);

    try {
      if (selectedProvider === 'google_oauth') {
        const res = await fetch('/api/email/auth/google?mode=json');
        const data = await res.json();
        if (data.url) {
          window.location.href = data.url;
          return;
        } else {
          throw new Error(data.error || 'Could not start the Google connection. Please refresh and try again.');
        }
      }

      if (selectedProvider === 'microsoft_oauth') {
        const res = await fetch('/api/email/auth/microsoft?mode=json');
        const data = await res.json().catch(() => ({}));
        if (data.url) {
          window.location.href = data.url;
          return;
        }
        throw new Error(data.error || 'Could not start the Microsoft connection. Please refresh and try again.');
      }

      if (selectedProvider === 'google_app_password') {
        const res = await fetch('/api/email/email-accounts/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'google_app_password',
            email: formEmail,
            name: formName,
            appPassword: formAppPassword,
            dailySendLimit: formDailyLimit,
          }),
        });
        const data = await res.json();
        if (!data.success) {
          throw new Error(data.error || 'Failed to connect App Password.');
        }

        const connectedEmail = formEmail;
        setIsModalOpen(false);
        resetForm();
        setSuccessMsg(`Successfully connected ${connectedEmail}`);
        toast.success(`Connected ${connectedEmail}`);
        await fetchAccounts();
        onAccountListChanged?.();
        emitEmailSetupRefresh();
        window.dispatchEvent(
          new CustomEvent('scalepods:data-mutated', {
            detail: { scope: 'email_accounts', source: 'email_accounts' },
          })
        );
        return;
      }

      if (selectedProvider === 'custom_imap_smtp') {
        const res = await fetch('/api/email/email-accounts/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'custom_imap_smtp',
            email: formEmail,
            name: formName,
            imapEnabled: formImapEnabled,
            sameAsSmtp: formSameAsSmtp,
            imapHost: formImapEnabled ? formImapHost : undefined,
            imapPort: formImapEnabled ? formImapPort : undefined,
            imapUsername: formImapEnabled
              ? formSameAsSmtp
                ? formSmtpUser || formEmail
                : formImapUser || formEmail
              : undefined,
            imapPassword: formImapEnabled
              ? formSameAsSmtp
                ? formSmtpPass
                : formImapPass
              : undefined,
            smtpHost: formSmtpHost,
            smtpPort: formSmtpPort,
            smtpUsername: formSmtpUser || formEmail,
            smtpPassword: formSmtpPass,
            dailySendLimit: formDailyLimit,
          }),
        });
        const data = await res.json();
        if (!data.success) {
          throw new Error(data.error || 'Failed to verify IMAP/SMTP credentials.');
        }

        const connectedEmail = formEmail;
        setIsModalOpen(false);
        resetForm();
        setSuccessMsg(`Successfully connected ${connectedEmail}`);
        toast.success(`Connected ${connectedEmail}`);
        await fetchAccounts();
        onAccountListChanged?.();
        emitEmailSetupRefresh();
        window.dispatchEvent(
          new CustomEvent('scalepods:data-mutated', {
            detail: { scope: 'email_accounts', source: 'email_accounts' },
          })
        );
        return;
      }
    } catch (err: any) {
      setModalError(err?.message || 'Connection failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = () => {
    setFormEmail('');
    setFormName('');
    setFormAppPassword('');
    setFormImapEnabled(true);
    setFormSameAsSmtp(true);
    setFormImapHost('');
    setFormImapPort(993);
    setFormImapUser('');
    setFormImapPass('');
    setFormSmtpHost('');
    setFormSmtpPort(465);
    setFormSmtpUser('');
    setFormSmtpPass('');
    setFormDailyLimit(30);
    setShowAppPassword(false);
    setShowSmtpPassword(false);
    setShowImapPassword(false);
    setModalError(null);
  };

  const closeConnectModal = () => {
    resetForm();
    setIsModalOpen(false);
  };

  const handleProviderTabChange = (provider: SupabaseEmailProvider) => {
    resetForm();
    setSelectedProvider(provider);
  };

  const applyProviderPreset = (preset: EmailProviderPreset) => {
    setFormSmtpHost(preset.smtpHost);
    setFormSmtpPort(preset.smtpPort);
    setFormImapEnabled(true);
    setFormImapHost(preset.imapHost);
    setFormImapPort(preset.imapPort);
    setModalError(null);
  };

  const handleReconnectAccount = async (acc: SupabaseEmailAccount) => {
    if (acc.provider === 'microsoft_oauth') {
      try {
        const res = await fetch(`/api/email/auth/microsoft?mode=json&login_hint=${encodeURIComponent(acc.email)}`);
        const data = await res.json().catch(() => ({}));
        if (data.url) {
          window.location.href = data.url;
          return;
        }
        setErrorMsg(data.error || 'Could not start the Microsoft reconnect. Please refresh and try again.');
      } catch (err: any) {
        setErrorMsg(err?.message || 'Could not start the Microsoft reconnect');
      }
      return;
    }
    if (acc.provider === 'google_oauth') {
      try {
        const res = await fetch('/api/email/auth/google?mode=json');
        const data = await res.json();
        if (data.url) {
          window.location.href = data.url;
          return;
        }
        setErrorMsg(data.error || 'Could not start the Google reconnect. Please refresh and try again.');
      } catch (err: any) {
        setErrorMsg(err?.message || 'Could not initiate Google OAuth reconnect');
      }
      return;
    }

    resetForm();
    setSelectedProvider(acc.provider);
    setFormEmail(acc.email);
    setFormName(acc.display_name || '');
    setFormSmtpHost(acc.smtp_host || '');
    setFormSmtpPort(acc.smtp_port || 465);
    setFormImapEnabled(acc.imap_enabled !== false);
    setFormImapHost(acc.imap_host || '');
    setFormImapPort(acc.imap_port || 993);
    setFormDailyLimit(acc.daily_send_limit || 30);
    setIsModalOpen(true);
  };

  const formatProvider = (p: SupabaseEmailProvider) => {
    switch (p) {
      case 'google_oauth':
        return <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium bg-brand/10 text-brand border border-brand/20">Google OAuth</span>;
      case 'microsoft_oauth':
        return <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium bg-brand/10 text-brand border border-brand/20">Microsoft</span>;
      case 'google_app_password':
        return <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium bg-warning/10 text-warning border border-warning/20">App Password</span>;
      case 'custom_imap_smtp':
        return <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium bg-success/10 text-success border border-success/20">Custom IMAP/SMTP</span>;
      default:
        return <span className="text-xs text-fg-3">{p}</span>;
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto min-w-0 w-full">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-2 border-b border-line">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-fg tracking-tight flex items-center gap-2">
            <Mail className="w-4 h-4 text-brand shrink-0" />
            <span>Email Accounts</span>
          </h2>
          <p className="text-xs text-fg-3 mt-0.5">
            Manage sending inboxes, daily dispatch caps, and verified SMTP/IMAP connections stored with AES-256-GCM encryption.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 lg:shrink-0 lg:flex-nowrap">
          {!canDeleteAccount && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface border border-line text-[11px] text-fg-3">
              Role: <strong className="text-fg capitalize">{workspaceRole}</strong>
              <InfoTooltip content="Disconnecting mailboxes requires Workspace Admin or Owner permission" />
            </span>
          )}
          <button
            onClick={() => fetchAccounts()}
            disabled={isLoading}
            className="p-2 rounded-lg bg-surface hover:bg-surface-2 border border-line text-fg-3 hover:text-fg transition-colors"
            title="Refresh Inboxes"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => setIsGoogleAdminModalOpen(true)}
            className="px-3 py-2 rounded-lg bg-surface hover:bg-surface-2 border border-line text-fg hover:text-fg font-medium text-xs flex items-center gap-1.5 transition-colors shadow-sm"
            title="Google Workspace Admin Console Whitelist Instructions"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-brand" />
            <span>Google Admin Setup</span>
          </button>
          <button
            data-guide="email-connect-inbox"
            onClick={() => {
              resetForm();
              setIsModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white font-medium text-xs flex items-center gap-1.5 shadow-sm transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Connect inbox</span>
          </button>
        </div>
      </div>

      {/* Notifications */}
      {errorMsg && (
        <div className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-danger text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-danger" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg(null)} className="text-fg-3 hover:text-fg">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-lg bg-success/10 border border-success/30 text-success text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-success" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="text-fg-3 hover:text-fg">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Over-Limit Plan Inbox Warning */}
      {overLimitInboxes?.is_over_limit && (
        <div className="p-3.5 rounded-xl bg-warning/10 border border-warning/35 text-warning text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 text-warning mt-0.5" />
            <div>
              <strong>
                Plan Inbox Cap Enforced ({overLimitInboxes.active_count} / {overLimitInboxes.allowed_count}{' '}
                inboxes allowed):
              </strong>{' '}
              Extra inbox(es) ({overLimitInboxes.paused_emails.join(', ')}) are paused from campaign dispatch until
              you upgrade your plan or disconnect an account.
            </div>
          </div>
          <a
            href="/dashboard/billing"
            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold text-[11px] shrink-0"
          >
            Upgrade Plan
          </a>
        </div>
      )}

      {/* Workspace Plan Quotas & System Workers Status Card */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* Connected Inboxes Quota */}
        <div className="bg-surface border border-line rounded-xl p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-fg-3 flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-brand" />
              Connected Inboxes
            </span>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-brand/10 text-brand border border-brand/20 font-semibold">
              {({ free: 'Free', starter: 'Basic', growth: 'Growth', scale: 'Enterprise' } as Record<string, string>)[
                String(usage?.plan_tier || 'free')
              ] || usage?.plan_tier}
            </span>
          </div>
          <div className="mt-3">
            <div className="flex items-baseline justify-between text-xs tabular-nums">
              <span className="text-xl font-bold text-fg font-mono">
                {usage?.inboxes.used ?? accounts.length}
              </span>
              <span className="text-fg-3 font-mono">/ {formatQuotaLimit(usage?.inboxes.max ?? 5, 'inboxes')}</span>
            </div>
            <div className="w-full bg-surface-3 h-1.5 rounded-full mt-2 overflow-hidden">
              <div
                className={`${isUnlimitedQuota(usage?.inboxes.max ?? 5) ? 'bg-tint/10' : 'bg-brand'} h-full rounded-full transition-all duration-300`}
                style={{
                  width: isUnlimitedQuota(usage?.inboxes.max ?? 5)
                    ? '12%'
                    : `${getQuotaProgressPercent(usage?.inboxes.used ?? accounts.length, usage?.inboxes.max ?? 5)}%`,
                }}
              />
            </div>
          </div>
        </div>

        {/* Active Leads Quota */}
        <div className="bg-surface border border-line rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-fg-3 flex items-center gap-1.5 whitespace-nowrap">
              <HardDrive className="w-3.5 h-3.5 text-brand" />
              Active Leads
            </span>
          </div>
          <div className="mt-3">
            <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
              <span className="text-xl font-bold text-fg font-mono whitespace-nowrap">
                {(usage?.leads.used ?? 0).toLocaleString()}
              </span>
              <span className="text-fg-3 font-mono whitespace-nowrap">
                / {formatQuotaLimit(usage?.leads.max ?? 1000, 'leads')}
              </span>
            </div>
            <div className="w-full bg-surface-2 h-1.5 rounded-full mt-2 overflow-hidden border border-line">
              <div
                className={`${isUnlimitedQuota(usage?.leads.max ?? 1000) ? 'bg-tint/10' : 'bg-indigo-500'} h-full rounded-full transition-all duration-300`}
                style={{
                  width: isUnlimitedQuota(usage?.leads.max ?? 1000)
                    ? '12%'
                    : `${getQuotaProgressPercent(usage?.leads.used ?? 0, usage?.leads.max ?? 1000)}%`,
                }}
              />
            </div>
          </div>
        </div>

        {/* Monthly Sends Quota */}
        <div className="bg-surface border border-line rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-fg-3 flex items-center gap-1.5 whitespace-nowrap">
              <Send className="w-3.5 h-3.5 text-success" />
              Monthly Sends
            </span>
            {usage?.cycle_resets_at && (
              <span className="text-[10px] text-fg-3 whitespace-nowrap">
                Resets {new Date(usage.cycle_resets_at).toLocaleDateString()}
              </span>
            )}
          </div>
          <div className="mt-3">
            <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
              <span className="text-xl font-bold text-fg font-mono whitespace-nowrap">
                {(usage?.monthly_sends.used ?? 0).toLocaleString()}
              </span>
              <span className="text-fg-3 font-mono whitespace-nowrap">
                / {formatQuotaLimit(usage?.monthly_sends.max ?? 5000, 'sends')}
              </span>
            </div>
            <div className="w-full bg-surface-2 h-1.5 rounded-full mt-2 overflow-hidden border border-line">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  isUnlimitedQuota(usage?.monthly_sends.max ?? 5000)
                    ? 'bg-tint/10'
                    : (usage?.monthly_sends.used ?? 0) >= (usage?.monthly_sends.max ?? 5000)
                    ? 'bg-rose-500'
                    : 'bg-emerald-500'
                }`}
                style={{
                  width: isUnlimitedQuota(usage?.monthly_sends.max ?? 5000)
                    ? '12%'
                    : `${getQuotaProgressPercent(usage?.monthly_sends.used ?? 0, usage?.monthly_sends.max ?? 5000)}%`,
                }}
              />
            </div>
          </div>
        </div>

        {/* System Workers Status */}
        <div className="bg-surface border border-line rounded-xl p-4 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-fg-3 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-warning" />
              System Workers
            </span>
            <button
              onClick={() => fetchUsageAndWorkers()}
              disabled={isLoadingUsage}
              className="text-fg-3 hover:text-fg transition-colors"
              title="Refresh Worker Status"
            >
              <RefreshCw className={`w-3 h-3 ${isLoadingUsage ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="mt-3 space-y-2">
            {[
              { name: 'dispatch_worker', label: 'Dispatch Worker' },
              { name: 'reply_sync_worker', label: 'Reply Sync' },
            ].map(({ name, label }) => {
              const w = workers.find((x) => x.worker_name === name);
              const isRunning = w?.status === 'running';
              const isOk = (w?.status === 'ok' || isRunning) && !w?.is_stale;
              const isStale = !!w?.is_stale;
              const last = w?.last_finished_at ? new Date(w.last_finished_at) : null;
              const sameDay = last ? last.toDateString() === new Date().toDateString() : false;
              const lastLabel = last
                ? last.toLocaleString([], sameDay
                    ? { hour: '2-digit', minute: '2-digit' }
                    : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                : 'Idle';
              return (
                <div key={name} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isStale
                          ? 'bg-danger'
                          : isOk
                          ? isRunning
                            ? 'bg-amber-400 animate-pulse'
                            : 'bg-emerald-400'
                          : 'bg-fg-4'
                      }`}
                    />
                    <span className="text-fg font-medium">{label}</span>
                    {isStale && <span className="text-[10px] text-danger">Delayed</span>}
                  </div>
                  <span
                    className={`text-[10px] font-mono ${isStale ? 'text-danger' : 'text-fg-3'}`}
                    title={isStale ? 'This background job has not run recently. Scheduled emails wait until it runs again.' : undefined}
                  >
                    {lastLabel}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Table */}
      <div className="bg-surface border border-line rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-line text-[11.5px] font-medium text-fg-3 bg-canvas/60 r whitespace-nowrap">
                <th className="py-3 pl-3 pr-2 whitespace-nowrap">Email</th>
                <th className="py-3 px-2 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    Provider
                    <InfoTooltip label="About provider" content={EMAIL_HELP.mailboxProvider} side="bottom" />
                  </span>
                </th>
                <th className="hidden 2xl:table-cell py-3 px-2 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    ESP
                    <InfoTooltip label="About esp" content={EMAIL_HELP.mailboxEsp} side="bottom" />
                  </span>
                </th>
                <th className="py-3 px-2 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    DNS Health
                    <InfoTooltip label="About dns health" content={EMAIL_HELP.dnsHealth} side="bottom" />
                  </span>
                </th>
                <th className="py-3 px-2 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    DKIM Selector
                    <InfoTooltip label="About dkim selector" content={EMAIL_HELP.dkimSelector} side="bottom" />
                  </span>
                </th>
                {isTrackingDomainsEnabled() && (
<th className="py-3 px-2 whitespace-nowrap min-w-[115px]">
                  <span className="inline-flex items-center gap-1">
                    Tracking Domain
                    <InfoTooltip label="About tracking domain" content={EMAIL_HELP.trackingDomain} side="bottom" />
                  </span>
                </th>
)}
                <th className="py-3 px-2 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    Daily Limit
                    <InfoTooltip label="About daily limit" content={EMAIL_HELP.dailyLimit} side="bottom" />
                  </span>
                </th>
                <th className="hidden 2xl:table-cell py-3 px-2 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    Sent today
                    <InfoTooltip label="About sent today" content={EMAIL_HELP.sentToday} side="bottom" />
                  </span>
                </th>
                <th className="py-3 px-2 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    Status
                    <InfoTooltip label="About status" content={EMAIL_HELP.mailboxStatus} side="bottom" />
                  </span>
                </th>
                <th className="md:sticky md:right-0 md:z-[1] py-3 pl-3 pr-3 text-right whitespace-nowrap bg-surface border-l border-line shadow-[-10px_0_12px_-12px_rgb(0_0_0/0.45)]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {isLoading && accounts.length === 0 ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx}>
                    <td colSpan={10} className="px-3 py-3">
                      <div className="flex items-center gap-4">
                        <SkeletonBlock className="h-4 w-48" />
                        <SkeletonBlock className="h-4 w-20" />
                        <SkeletonBlock className="h-4 w-16" />
                        <SkeletonBlock className="h-4 flex-1" />
                        <SkeletonBlock className="h-4 w-16" />
                      </div>
                    </td>
                  </tr>
                ))
              ) : accounts.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-xs text-fg-3">
                    No email accounts connected in this workspace yet.
                    <div className="mt-3">
                      <button
                        onClick={() => {
                          resetForm();
                          setIsModalOpen(true);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white font-medium text-xs inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Connect First Inbox</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                accounts.map((acc) => (
                  <tr key={acc.id} className="group/row hover:bg-surface-2 transition-colors">
                    {/* Email & Name (click to open Account Details Drawer) */}
                    <td
                      className="py-3 pl-3 pr-2 cursor-pointer group"
                      onClick={() => setDrawerAccount(acc)}
                    >
                      <div className="flex flex-col max-w-[165px]">
                        <span className="font-semibold text-fg group-hover:text-brand transition-colors truncate" title={acc.email}>
                          {acc.email}
                        </span>
                        {acc.display_name && acc.display_name !== acc.email && (
                          <span className="text-[11px] text-fg-3 truncate">{acc.display_name}</span>
                        )}
                        {Array.isArray(acc.tags) && acc.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {acc.tags.slice(0, 2).map((t) => (
                              <span
                                key={t}
                                className="px-1.5 py-0.2 rounded bg-surface-2 border border-line text-[10px] text-fg-3"
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </td>

                    {/* Provider */}
                    <td className="py-3 px-2 whitespace-nowrap">{formatProvider(acc.provider)}</td>

                    {/* ESP */}
                    <td className="hidden 2xl:table-cell py-3 px-2 whitespace-nowrap">
                      {acc.esp_type === 'google' ? (
                        <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-brand/10 text-brand border border-brand/20">
                          Google
                        </span>
                      ) : acc.esp_type === 'microsoft' ? (
                        <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-brand/10 text-brand border border-brand/20">
                          Microsoft
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-surface-3 text-fg-3 border border-tint/[0.16]">
                          Other
                        </span>
                      )}
                    </td>

                    {/* DNS Health */}
                    <td className="py-3 px-2 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                            acc.dns_health?.spf
                              ? 'bg-success/10 text-success border-success/30'
                              : acc.dns_health?.spf === false
                              ? 'bg-danger/10 text-danger border-danger/30'
                              : 'bg-surface-3 text-fg-3 border-tint/[0.16]'
                          }`}
                          title={acc.dns_health?.spf ? 'SPF record valid' : 'SPF record missing or invalid'}
                        >
                          SPF
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                            acc.dns_health?.dkim
                              ? 'bg-success/10 text-success border-success/30'
                              : acc.dns_health?.dkim === false
                              ? 'bg-danger/10 text-danger border-danger/30'
                              : 'bg-surface-3 text-fg-3 border-tint/[0.16]'
                          }`}
                          title={acc.dns_health?.dkim ? 'DKIM selector valid' : 'DKIM record missing or invalid'}
                        >
                          DKIM
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                            acc.dns_health?.dmarc
                              ? 'bg-success/10 text-success border-success/30'
                              : acc.dns_health?.dmarc === false
                              ? 'bg-danger/10 text-danger border-danger/30'
                              : 'bg-surface-3 text-fg-3 border-tint/[0.16]'
                          }`}
                          title={acc.dns_health?.dmarc ? 'DMARC record valid' : 'DMARC record missing or invalid'}
                        >
                          DMARC
                        </span>
                        <button
                          data-guide="email-dns-check"
                          onClick={() => handleCheckDns(acc.id)}
                          disabled={checkingDnsId === acc.id}
                          className="p-1 rounded hover:bg-surface-3 text-fg-3 hover:text-fg transition-colors ml-1"
                          title="Check DNS health now (SPF, DKIM, DMARC)"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${
                              checkingDnsId === acc.id ? 'animate-spin text-brand' : ''
                            }`}
                          />
                        </button>
                      </div>
                    </td>

                    {/* DKIM Selector (Inline Editable) */}
                    <td className="py-3 px-2 font-mono whitespace-nowrap">
                      {editingDkimId === acc.id ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            placeholder="selector1"
                            value={editingDkimVal}
                            onChange={(e) => setEditingDkimVal(e.target.value)}
                            className="w-20 px-1.5 py-0.5 rounded bg-surface-2 border border-brand text-fg text-xs font-mono focus:outline-none"
                          />
                          <button
                            onClick={() => handleSaveDkim(acc.id)}
                            className="p-1 rounded bg-brand-solid hover:bg-brand-solid-hover text-white"
                            title="Save Selector"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => setEditingDkimId(null)}
                            className="p-1 rounded bg-surface-2 hover:bg-fg-4 text-fg-2 border border-line"
                            title="Cancel"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => {
                            setEditingDkimId(acc.id);
                            setEditingDkimVal(acc.dkim_selector || '');
                          }}
                          className="group inline-flex items-center gap-1 text-fg-2 hover:text-fg max-w-[92px]"
                          title="Click to set custom DKIM selector"
                        >
                          <span className={`truncate ${acc.dkim_selector ? 'text-brand' : 'text-fg-3'}`}>
                            {acc.dkim_selector || '(auto)'}
                          </span>
                          <Edit2 className="w-3 h-3 text-fg-3 opacity-60 group-hover:opacity-100 group-hover:text-brand transition-opacity shrink-0" />
                        </button>
                      )}
                    </td>

                    {/* Tracking Domain (Custom Select) */}
                    {isTrackingDomainsEnabled() && (
<td className="py-3 px-2 whitespace-nowrap">
                      <Select
                        value={acc.custom_tracking_domain_id || ''}
                        onValueChange={(val) => handleBindTrackingDomain(acc.id, val || null)}
                        className="min-w-[156px] max-w-[200px]"
                        triggerClassName="w-full min-w-[156px] max-w-[200px] flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] hover:border-tint/[0.16] text-xs text-fg whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 cursor-pointer"
                        options={[
                          { value: '', label: 'Default (App URL)' },
                          ...trackingDomains.map((d) => ({
                            value: d.id,
                            label: d.domain,
                            badge: d.status === 'verified' ? 'Verified' : 'Unverified',
                          })),
                        ]}
                      />
                    </td>
)}

                    {/* Daily Limit (Inline Editable) */}
                    <td className="py-3 px-2 font-mono whitespace-nowrap">
                      {editingLimitId === acc.id ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            max={2000}
                            value={editingLimitVal}
                            onChange={(e) => setEditingLimitVal(parseInt(e.target.value, 10) || 1)}
                            className="w-16 px-1.5 py-0.5 rounded bg-surface-2 border border-brand text-fg text-xs text-center focus:outline-none"
                          />
                          <button
                            onClick={() => handleSaveLimit(acc.id)}
                            className="p-1 rounded bg-brand-solid hover:bg-brand-solid-hover text-white"
                            title="Save"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => setEditingLimitId(null)}
                            className="p-1 rounded bg-surface-2 hover:bg-fg-4 text-fg-2 border border-line"
                            title="Cancel"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => {
                            setEditingLimitId(acc.id);
                            setEditingLimitVal(acc.daily_send_limit || 30);
                          }}
                          className="group inline-flex items-center gap-1 text-fg hover:text-fg whitespace-nowrap"
                          title="Click to edit daily limit"
                        >
                          <span>{(acc.daily_send_limit || 30).toLocaleString()} / day</span>
                          <Edit2 className="w-3 h-3 text-fg-3 opacity-60 group-hover:opacity-100 group-hover:text-brand transition-opacity" />
                        </button>
                      )}
                      {/* narrower screens fold "Sent today" in here so the Status column isn't hidden behind Actions */}
                      <div className="2xl:hidden text-[10px] text-fg-3">
                        {(acc.emails_sent_today || 0).toLocaleString()} sent today
                      </div>
                    </td>

                    {/* Sent Today */}
                    <td className="hidden 2xl:table-cell py-3 px-2 font-mono text-fg-2 whitespace-nowrap">
                      {(acc.emails_sent_today || 0).toLocaleString()}
                    </td>

                    {/* Status */}
                    <td className="py-3 px-2 whitespace-nowrap">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-1.5">
                          <ScalePodsStatusBeacon
                            active={
                              acc.connection_status !== 'needs_reconnect' &&
                              acc.status !== 'needs_reconnect' &&
                              (acc.status === 'connected' || acc.status === 'active') &&
                              acc.is_active
                            }
                            color={
                              acc.connection_status === 'needs_reconnect' || acc.status === 'needs_reconnect'
                                ? 'amber'
                                : (acc.status === 'connected' || acc.status === 'active') && acc.is_active
                                ? 'emerald'
                                : acc.status === 'error'
                                ? 'rose'
                                : 'zinc'
                            }
                          />
                          {acc.connection_status === 'needs_reconnect' || acc.status === 'needs_reconnect' ? (
                            <ScalePodsTooltip
                              content={
                                acc.pause_reason ||
                                acc.last_error ||
                                'OAuth or SMTP authorization expired or revoked. Click Reconnect to re-authorize.'
                              }
                            >
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-warning/10 text-warning border border-warning/30 cursor-help">
                                Needs Reconnect
                              </span>
                            </ScalePodsTooltip>
                          ) : !acc.is_active && acc.pause_reason ? (
                            <ScalePodsTooltip content={acc.pause_reason}>
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-danger/10 text-danger border border-danger/30 cursor-help">
                                Auto-Paused
                              </span>
                            </ScalePodsTooltip>
                          ) : (
                            <span className="text-[11px] font-medium text-fg-2 capitalize">
                              {!acc.is_active ? 'Paused' : acc.status}
                            </span>
                          )}
                        </div>
                        {acc.imap_enabled === false && (
                          <span className="text-[10px] text-fg-3 font-mono">
                            SMTP-only
                          </span>
                        )}
                        {syncScopeSupported && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-surface-2 border border-line text-fg-2">
                            {(acc as any).sync_scope === 'campaign_only' ? 'Campaign only' : 'All mail'}
                          </span>
                        )}
                        <span className="text-[10px] text-fg-3 tabular-nums">
                          {(acc as any).last_synced_at
                            ? `Synced ${(() => {
                                const mins = Math.floor((Date.now() - new Date((acc as any).last_synced_at).getTime()) / 60000);
                                if (mins < 1) return 'just now';
                                if (mins < 60) return `${mins}m ago`;
                                const hrs = Math.floor(mins / 60);
                                return hrs < 24 ? `${hrs}h ago` : `${Math.floor(hrs / 24)}d ago`;
                              })()}`
                            : 'Never synced'}
                        </span>
                        {((acc as any).last_sync_error || acc.last_error) && (
                          <ScalePodsTooltip content={String((acc as any).last_sync_error || acc.last_error)}>
                            <span className="text-[10px] text-danger truncate max-w-[140px] cursor-help">
                              Sync err
                            </span>
                          </ScalePodsTooltip>
                        )}
                      </div>
                    </td>

                    {/* Actions: pinned to the right edge so they stay visible while the wide table scrolls */}
                    <td className="md:sticky md:right-0 md:z-[1] py-3 pl-3 pr-3 text-right whitespace-nowrap bg-surface group-hover/row:bg-surface-2 transition-colors border-l border-line shadow-[-10px_0_12px_-12px_rgb(0_0_0/0.45)]">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleSyncAccount(acc)}
                          disabled={syncingAccountId === acc.id || !acc.is_active}
                          title="Sync replies now"
                          aria-label={`Sync ${acc.email} now`}
                          className="p-1.5 rounded bg-surface-2 border border-tint/[0.14] text-fg-2 hover:text-brand hover:border-brand/30 transition-colors disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${syncingAccountId === acc.id ? 'animate-spin text-brand' : ''}`} />
                        </button>
                        {acc.connection_status === 'needs_reconnect' || acc.status === 'needs_reconnect' ? (
                          <button
                            onClick={() => handleReconnectAccount(acc)}
                            className="px-2 py-1 rounded text-[11px] font-semibold bg-warning/15 border border-warning/40 text-warning hover:bg-warning/25 transition-colors"
                          >
                            Reconnect
                          </button>
                        ) : (
                          <button
                            onClick={() => handleToggleActive(acc.id, acc.is_active)}
                            className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                              acc.is_active
                                ? 'bg-surface-2 border-line text-fg-2 hover:text-fg hover:border-tint/[0.16]'
                                : 'bg-success/10 border-success/30 text-success hover:bg-success/20'
                            }`}
                          >
                            {acc.is_active ? 'Pause' : 'Activate'}
                          </button>
                        )}

                        <button
                          data-guide="email-inbox-identity"
                          onClick={() => setDrawerAccount(acc)}
                          className="p-1.5 rounded bg-surface-2 border border-tint/[0.14] text-fg-2 hover:text-brand hover:border-brand/30 transition-colors"
                          title="Edit inbox: name, signature, daily limit"
                          aria-label={`Edit ${acc.email}`}
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>

                        {canDeleteAccount ? (
                          <button
                            onClick={() => handleDeleteAccount(acc.id, acc.email)}
                            className="p-1.5 rounded bg-surface-2 border border-tint/[0.14] text-fg-2 hover:text-danger hover:border-danger/30 transition-colors"
                            title="Disconnect Account"
                            aria-label={`Disconnect ${acc.email}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <span className="inline-flex items-center p-1.5 rounded bg-surface-2 border border-line text-fg-3 cursor-not-allowed">
                            <InfoTooltip content="Requires Workspace Admin or Owner permission" />
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ======================================================== */}
      {/* CUSTOM TRACKING DOMAINS (CNAME SETUP) SECTION           */}
      {/* ======================================================== */}
      {isTrackingDomainsEnabled() && (
<div
        data-guide="email-dns-tracking"
        className="bg-surface border border-tint/[0.08] rounded-xl p-5 shadow-sm space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-tint/[0.08]">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-fg flex items-center gap-2">
              <Globe className="w-4 h-4 text-brand shrink-0" />
              <span>Custom Tracking Domains (CNAME)</span>
              <InfoHoverCard
                title="DNS CNAME Setup"
                description="Point your branded tracking subdomain (for example track.yourdomain.com) to the ScalePods proxy in your DNS provider. Keep Cloudflare proxy (orange cloud) disabled until verified."
                example={[
                  { label: 'Record Type', value: 'CNAME' },
                  { label: 'Host', value: 'track' },
                  { label: 'Target', value: DEFAULT_CNAME_TARGET },
                ]}
              />
            </h3>
            <p className="text-xs text-fg-3 mt-0.5 truncate">
              Route opens and clicks through a branded CNAME subdomain.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] font-mono text-xs min-w-0 shrink-0">
            <span className="text-fg-3">CNAME →</span>
            <span className="text-success truncate max-w-[190px]">{DEFAULT_CNAME_TARGET}</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(DEFAULT_CNAME_TARGET);
                setCopiedCname(true);
                setTimeout(() => setCopiedCname(false), 2000);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-tint/[0.06] hover:bg-tint/[0.12] text-fg text-[10px] transition-colors shrink-0"
            >
              {copiedCname ? <ScalePodsCheckDraw size={12} className="text-success" /> : <Copy className="w-3 h-3" />}
              <span>{copiedCname ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        {/* Add Domain Form */}
        <form onSubmit={handleAddTrackingDomain} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <input
            type="text"
            placeholder="e.g. track.outreachdomain.com"
            value={newDomainInput}
            onChange={(e) => setNewDomainInput(e.target.value)}
            className="flex-1 min-w-0 w-full sm:w-auto max-w-md px-3 py-2 rounded-lg bg-canvas border border-line text-fg text-xs font-mono focus:outline-none focus:border-brand"
          />
          <button
            type="submit"
            disabled={isAddingDomain || !newDomainInput.trim()}
            className="px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:bg-brand/50 text-white font-medium text-xs inline-flex items-center gap-1.5 transition-colors"
          >
            {isAddingDomain ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            <span>Add Domain</span>
          </button>
        </form>

        {/* Domains List Table */}
        <div className="border border-line rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-line text-[11px] font-medium text-fg-3 bg-canvas/50 r">
                <th className="py-2.5 px-3">Domain</th>
                <th className="py-2.5 px-3">CNAME Target</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Last Checked</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {isLoadingDomains && trackingDomains.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-xs text-fg-3">
                    <Loader2 className="w-3.5 h-3.5 animate-spin mx-auto mb-1 text-brand" />
                    Loading custom tracking domains...
                  </td>
                </tr>
              ) : trackingDomains.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-xs text-fg-3">
                    No custom tracking domains registered. Add one above to start tracking with your own domain.
                  </td>
                </tr>
              ) : (
                trackingDomains.map((dom) => (
                  <tr key={dom.id} className="hover:bg-surface-2 transition-colors">
                    <td className="py-2.5 px-3 font-mono font-medium text-fg">{dom.domain}</td>
                    <td className="py-2.5 px-3 font-mono text-fg-3">{dom.cname_target}</td>
                    <td className="py-2.5 px-3">
                      {dom.status === 'verified' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-success/10 text-success border border-success/20">
                          <CheckCircle2 className="w-3 h-3" />
                          Verified
                        </span>
                      ) : dom.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-danger/10 text-danger border border-danger/20">
                          <AlertCircle className="w-3 h-3" />
                          Failed
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-warning/10 text-warning border border-warning/20">
                          <AlertCircle className="w-3 h-3" />
                          Pending DNS
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-fg-3">
                      {dom.last_checked_at
                        ? new Date(dom.last_checked_at).toLocaleString()
                        : 'Never'}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => handleVerifyTrackingDomain(dom.id)}
                          disabled={verifyingDomainId === dom.id}
                          className="px-2 py-1 rounded bg-canvas hover:bg-surface-3 border border-line text-fg-2 hover:text-fg text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
                          title="Verify DNS CNAME now"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${
                              verifyingDomainId === dom.id ? 'animate-spin text-brand' : ''
                            }`}
                          />
                          <span>Verify</span>
                        </button>
                        <button
                          onClick={() => handleDeleteTrackingDomain(dom.id, dom.domain)}
                          className="p-1 rounded text-fg-3 hover:text-danger hover:bg-danger/10 transition-colors"
                          title="Delete domain"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          </div>
        </div>
      </div>
)}

      {/* ======================================================== */}
      {/* ADD NEW INBOX MODAL                                      */}
      {/* ======================================================== */}
      {isModalOpen && (
        <div
          data-email-modal="true"
          className="fixed inset-0 z-50 overflow-y-auto p-4 sm:p-6 flex items-start sm:items-center justify-center bg-scrim"
        >
          <div className="w-full max-w-2xl my-auto max-h-[calc(100dvh-2rem)] sm:max-h-[calc(100dvh-3rem)] flex flex-col overflow-hidden rounded-xl border border-line bg-surface text-fg shadow-2xl">
            {/* Modal Header */}
            <div className="p-4 border-b border-line flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-fg">Connect Email Account</h3>
                <p className="text-xs text-fg-3">Select an authentication method to add an inbox to your sending pool.</p>
              </div>
              <button
                type="button"
                onClick={closeConnectModal}
                aria-label="Close modal"
                className="p-1 rounded text-fg-3 hover:text-fg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Provider Picker Tabs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 p-3 gap-2 border-b border-line bg-canvas/50 shrink-0">
              <button
                type="button"
                onClick={() => handleProviderTabChange('google_oauth')}
                className={`py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors border ${
                  selectedProvider === 'google_oauth'
                    ? 'bg-brand/15 border-brand text-brand font-semibold'
                    : 'bg-surface border-line text-fg-3 hover:text-fg'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Google OAuth</span>
              </button>

              <button
                type="button"
                onClick={() => handleProviderTabChange('microsoft_oauth')}
                className={`py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors border ${
                  selectedProvider === 'microsoft_oauth'
                    ? 'bg-brand/15 border-brand text-brand font-semibold'
                    : 'bg-surface border-line text-fg-3 hover:text-fg'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Microsoft</span>
              </button>

              <button
                type="button"
                onClick={() => handleProviderTabChange('google_app_password')}
                className={`py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors border ${
                  selectedProvider === 'google_app_password'
                    ? 'bg-brand/15 border-brand text-brand font-semibold'
                    : 'bg-surface border-line text-fg-3 hover:text-fg'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>App Password</span>
              </button>

              <button
                type="button"
                onClick={() => handleProviderTabChange('custom_imap_smtp')}
                className={`py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors border ${
                  selectedProvider === 'custom_imap_smtp'
                    ? 'bg-brand/15 border-brand text-brand font-semibold'
                    : 'bg-surface border-line text-fg-3 hover:text-fg'
                }`}
              >
                <Server className="w-3.5 h-3.5" />
                <span>IMAP / SMTP</span>
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleConnectSubmit} className="flex flex-col flex-1 min-h-0 text-xs">
              <div className="flex-1 overflow-y-auto min-h-0 p-4 space-y-4">
              {modalError && (
                <div className="p-2.5 rounded-lg bg-danger/10 border border-danger/30 text-danger flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-danger mt-0.5" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <span className="block">{modalError}</span>
                    {selectedProvider === 'custom_imap_smtp' &&
                      formSmtpPort === 465 &&
                      /465|timeout|timed out|refused/i.test(modalError) && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormSmtpPort(587);
                            setModalError(null);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-warning/15 border border-warning/30 text-[11px] font-medium text-warning hover:bg-warning/25 transition-colors"
                        >
                          Switch SMTP to Port 587 (STARTTLS)
                        </button>
                      )}
                  </div>
                </div>
              )}

              {selectedProvider === 'google_oauth' && (
                <div className="space-y-4 py-2">
                  <p className="text-fg-2 leading-relaxed text-xs">
                    Connect any Google Workspace or personal Gmail inbox with OAuth 2.0 offline refresh tokens.
                  </p>

                  {/* GCP OAuth Client ID Box */}
                  <div className="p-3.5 rounded-lg bg-canvas border border-line space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-fg flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-brand" />
                        ScalePods GCP OAuth Client ID
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(
                            gcpClientId || '443866872189-8jmv738kkjirlkt4ba4j0e326jh4u4as.apps.googleusercontent.com'
                          );
                          setCopiedGcpClientId(true);
                          setTimeout(() => setCopiedGcpClientId(false), 2000);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-surface-3 hover:bg-fg-4 text-fg text-[11px] font-medium transition-colors"
                      >
                        {copiedGcpClientId ? (
                          <>
                            <Check className="w-3 h-3 text-success" />
                            <span className="text-success">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy Client ID</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="p-2 rounded bg-surface border border-line font-mono text-[11px] text-brand select-all break-all leading-relaxed">
                      {gcpClientId || '443866872189-8jmv738kkjirlkt4ba4j0e326jh4u4as.apps.googleusercontent.com'}
                    </div>
                    <p className="text-[10px] text-fg-3">
                      Search and whitelist this Client ID in your Google Workspace Admin Console to permit unrestricted sending & reply sync.
                    </p>
                  </div>

                  {/* Security & Privacy Note */}
                  <div className="p-3 rounded-lg bg-success/10 border border-success/25 text-[11px] text-fg-3 flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-success shrink-0 mt-0.5" />
                    <div className="space-y-0.5 leading-relaxed">
                      <span className="text-success font-semibold block">Security &amp; Privacy Note</span>
                      <span>
                        Trusting our Client ID in Google Admin Console only whitelists the app—no mailbox is accessible until each individual user explicitly grants OAuth consent, and all tokens are AES-256-GCM encrypted at rest.
                      </span>
                    </div>
                  </div>

                  {/* Step-by-Step Google Admin Console Setup Guide */}
                  <div className="p-3.5 rounded-lg bg-canvas border border-line space-y-3">
                    <div
                      className="flex items-center justify-between cursor-pointer select-none"
                      onClick={() => setShowAdminGuideInConnectModal(!showAdminGuideInConnectModal)}
                    >
                      <span className="text-xs font-semibold text-fg flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-success" />
                        Google Workspace Admin Whitelist Guide (admin.google.com)
                      </span>
                      <button type="button" className="text-fg-3 hover:text-fg">
                        {showAdminGuideInConnectModal ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    {showAdminGuideInConnectModal && (
                      <div className="space-y-2.5 text-[11px] text-fg-3 border-t border-line pt-2.5">
                        <p className="text-fg-2">
                          Follow these 7 steps to whitelist ScalePods and prevent <code className="text-danger font-mono">admin_policy_enforced</code> or <code className="text-danger font-mono">Access blocked</code> errors:
                        </p>
                        <ol className="space-y-2 list-decimal list-inside pl-1 text-fg-2 leading-relaxed">
                          <li>
                            Open <a href="https://admin.google.com/ac/owl/list?tab=apps" target="_blank" rel="noopener noreferrer" className="text-brand hover:underline font-mono inline-flex items-center gap-0.5">admin.google.com <ExternalLink className="w-2.5 h-2.5" /></a> and sign in with a Super Admin account.
                          </li>
                          <li>
                            Navigate to <span className="text-fg font-medium">Security</span> &rarr; <span className="text-fg font-medium">Access and data control</span> &rarr; <span className="text-fg font-medium">API controls</span>.
                          </li>
                          <li>
                            Under <span className="text-fg font-medium">App access control</span>, click <span className="text-fg font-medium">MANAGE THIRD-PARTY APP ACCESS</span>.
                          </li>
                          <li>
                            Click <span className="text-fg font-medium">Configure new app</span> &rarr; select <span className="text-fg font-medium">OAuth App Name Or Client ID</span>.
                          </li>
                          <li>
                            Paste the <span className="text-brand font-mono">Client ID</span> above into the search field, search, and click <span className="text-fg font-medium">Select</span> on ScalePods.
                          </li>
                          <li>
                            Choose <span className="text-fg font-medium">All users</span> (or your organizational unit) &rarr; set access to <span className="text-success font-semibold">Trusted</span> (bypasses restricted Gmail API scope blocks).
                          </li>
                          <li>
                            Click <span className="text-fg font-medium">Configure</span> / <span className="text-fg font-medium">Save</span>. Changes take 1–2 minutes to propagate.
                          </li>
                        </ol>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {selectedProvider === 'microsoft_oauth' && (
                <div className="space-y-3 py-2">
                  <p className="text-fg-2 leading-relaxed text-xs">
                    Sign in with Microsoft to connect an Outlook.com, Hotmail or Live inbox (or a Microsoft 365 work inbox).
                    No password is stored: ScalePods keeps an encrypted sign-in token that you can remove at any time from
                    your Microsoft account&apos;s privacy settings.
                  </p>
                  <div className="p-3 rounded-lg bg-canvas border border-line space-y-1.5 text-[11px] text-fg-3 leading-relaxed">
                    <p>
                      <span className="text-fg font-medium">Sending:</span> through Outlook&apos;s mail server, or through
                      Microsoft Graph when Microsoft has switched mail-server sign-in off for the inbox (common on new
                      personal accounts).
                    </p>
                    <p>
                      <span className="text-fg font-medium">Replies:</span> read from the inbox over IMAP every few minutes.
                    </p>
                    <p>
                      <span className="text-fg font-medium">Limits:</span> personal Outlook.com inboxes have low daily
                      limits, lower still for new accounts. New Microsoft inboxes start at 20 emails a day with the slow ramp on.
                    </p>
                  </div>
                </div>
              )}

              {selectedProvider === 'google_app_password' && (
                <div className="space-y-3">
                  <div className="p-2.5 rounded-lg bg-canvas border border-line text-[11px] text-fg-3 flex items-center justify-between">
                    <span>Auto-configured SSL endpoints:</span>
                    <span className="font-mono text-fg">smtp.gmail.com:465 &middot; imap.gmail.com:993</span>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="app_display_name" className="block text-fg-3 font-medium">Display Name *</label>
                    <input
                      id="app_display_name"
                      name="app_display_name"
                      type="text"
                      required
                      autoComplete="section-app-password name"
                      placeholder="Alex Rivera"
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-fg focus:outline-none focus:border-brand"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="app_mailbox_email" className="block text-fg-3 font-medium">Email Address *</label>
                    <input
                      id="app_mailbox_email"
                      name="app_mailbox_email"
                      type="email"
                      required
                      autoComplete="section-app-password email"
                      placeholder="you@yourdomain.com"
                      value={formEmail}
                      onChange={(e) => setFormEmail(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-fg focus:outline-none focus:border-brand"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="gmail_app_secret" className="block text-fg-3 font-medium">16-Character App Password *</label>
                    <div className="relative">
                      <input
                        id="gmail_app_secret"
                        name="gmail_app_secret"
                        type={showAppPassword ? 'text' : 'password'}
                        required
                        autoComplete="section-app-password new-password"
                        placeholder="••••••••••••••••"
                        value={formAppPassword}
                        onChange={(e) => setFormAppPassword(e.target.value)}
                        className="w-full px-3 py-2 pr-9 rounded-lg bg-canvas border border-line text-fg font-mono focus:outline-none focus:border-brand"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAppPassword((prev) => !prev)}
                        aria-label={showAppPassword ? 'Hide app password' : 'Show app password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-3 hover:text-fg"
                      >
                        {showAppPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <span className="text-[10px] text-fg-3 block">
                      Generated at myaccount.google.com/apppasswords with 2-Step Verification enabled. Both SMTP &amp; IMAP handshakes are verified automatically.
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-fg-3 font-medium">Daily Send Limit</label>
                    <input
                      type="number"
                      min={1}
                      max={2000}
                      value={formDailyLimit}
                      onChange={(e) => setFormDailyLimit(parseInt(e.target.value, 10) || 30)}
                      className="w-24 px-3 py-1.5 rounded-lg bg-canvas border border-line text-fg focus:outline-none focus:border-brand"
                    />
                  </div>
                </div>
              )}

              {selectedProvider === 'custom_imap_smtp' && (
                <div className="space-y-3">
                  {/* One-click Provider Presets */}
                  <div className="space-y-1.5">
                    <span className="block text-[10px] font-medium uppercase tracking-wider text-fg-3">
                      Quick Provider Presets
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {EMAIL_PROVIDER_PRESETS.map((preset) => {
                        const isActive =
                          formSmtpHost.trim().toLowerCase() === preset.smtpHost &&
                          formSmtpPort === preset.smtpPort;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => applyProviderPreset(preset)}
                            className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                              isActive
                                ? 'bg-brand/20 border-brand/50 text-brand'
                                : 'bg-surface-2 border-tint/[0.08] text-fg-3 hover:text-fg hover:border-tint/[0.16]'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="smtp_account_email" className="block text-fg-3 font-medium">Account Email *</label>
                      <input
                        id="smtp_account_email"
                        name="smtp_account_email"
                        type="email"
                        required
                        autoComplete="section-smtp email"
                        placeholder="you@yourdomain.com"
                        value={formEmail}
                        onChange={(e) => setFormEmail(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-fg focus:outline-none focus:border-brand"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="smtp_sender_name" className="block text-fg-3 font-medium">Sender Display Name</label>
                      <input
                        id="smtp_sender_name"
                        name="smtp_sender_name"
                        type="text"
                        autoComplete="section-smtp name"
                        placeholder="Alex Rivera"
                        value={formName}
                        onChange={(e) => setFormName(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-fg focus:outline-none focus:border-brand"
                      />
                    </div>
                  </div>

                  {/* SMTP Config (Required for Sending) */}
                  <div className="p-3 rounded-lg bg-canvas border border-line space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-fg">SMTP (Required for Sending)</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono border tabular-nums ${
                          formSmtpPort === 465
                            ? 'bg-success/10 border-success/30 text-success'
                            : 'bg-brand/10 border-brand/30 text-brand'
                        }`}
                      >
                        {resolveSmtpTransportSecurity(formSmtpPort).modeLabel}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="col-span-2 space-y-1">
                        <label className="text-[10px] text-fg-3">SMTP Host *</label>
                        <input
                          type="text"
                          required
                          placeholder="smtp.yourprovider.com"
                          value={formSmtpHost}
                          onChange={(e) => setFormSmtpHost(e.target.value)}
                          className="w-full px-2 py-1.5 rounded bg-surface border border-line text-fg focus:outline-none focus:border-brand"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-fg-3">Port *</label>
                        <input
                          type="number"
                          required
                          value={formSmtpPort}
                          onChange={(e) => setFormSmtpPort(parseInt(e.target.value, 10) || 465)}
                          className="w-full px-2 py-1.5 rounded bg-surface border border-line text-fg focus:outline-none focus:border-brand"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label htmlFor="smtp_mailbox_login" className="text-[10px] text-fg-3">SMTP Username</label>
                        <input
                          id="smtp_mailbox_login"
                          name="smtp_mailbox_login"
                          type="text"
                          autoComplete="section-smtp username"
                          placeholder="you@yourdomain.com"
                          value={formSmtpUser}
                          onChange={(e) => setFormSmtpUser(e.target.value)}
                          className="w-full px-2 py-1.5 rounded bg-surface border border-line text-fg focus:outline-none focus:border-brand"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="smtp_mailbox_secret" className="text-[10px] text-fg-3">SMTP Password *</label>
                        <div className="relative">
                          <input
                            id="smtp_mailbox_secret"
                            name="smtp_mailbox_secret"
                            type={showSmtpPassword ? 'text' : 'password'}
                            required
                            autoComplete="section-smtp new-password"
                            placeholder="••••••••••••••••"
                            value={formSmtpPass}
                            onChange={(e) => setFormSmtpPass(e.target.value)}
                            className="w-full px-2 py-1.5 pr-8 rounded bg-surface border border-line text-fg focus:outline-none focus:border-brand"
                          />
                          <button
                            type="button"
                            onClick={() => setShowSmtpPassword((prev) => !prev)}
                            aria-label={showSmtpPassword ? 'Hide SMTP password' : 'Show SMTP password'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-3 hover:text-fg"
                          >
                            {showSmtpPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* IMAP Config (Toggleable — Enabled by Default) */}
                  <div className="p-3 rounded-lg bg-canvas border border-line space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div
                        onClick={() => setFormImapEnabled(!formImapEnabled)}
                        className="inline-flex items-center gap-2 cursor-pointer select-none"
                      >
                        <Checkbox
                          checked={formImapEnabled}
                          onCheckedChange={(val) => setFormImapEnabled(val)}
                          ariaLabel="Enable IMAP"
                        />
                        <span className="text-[11px] font-semibold text-fg">IMAP (Incoming Reply Sync)</span>
                      </div>

                      {formImapEnabled && (
                        <div
                          onClick={() => setFormSameAsSmtp(!formSameAsSmtp)}
                          className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[11px] text-fg-3 hover:text-fg"
                        >
                          <Checkbox
                            checked={formSameAsSmtp}
                            onCheckedChange={(val) => setFormSameAsSmtp(val)}
                            ariaLabel="Same credentials as SMTP"
                          />
                          <span>Same credentials as SMTP</span>
                        </div>
                      )}
                    </div>

                    {formImapEnabled ? (
                      <>
                        <div className="flex items-center justify-between text-[10px] text-fg-3">
                          <span>Incoming sync security</span>
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono border tabular-nums ${
                              formImapPort === 993
                                ? 'bg-success/10 border-success/30 text-success'
                                : 'bg-brand/10 border-brand/30 text-brand'
                            }`}
                          >
                            {resolveImapTransportSecurity(formImapPort).modeLabel}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div className="col-span-2 space-y-1">
                            <label className="text-[10px] text-fg-3">IMAP Host *</label>
                            <input
                              type="text"
                              required={formImapEnabled}
                              placeholder="imap.yourprovider.com"
                              value={formImapHost}
                              onChange={(e) => setFormImapHost(e.target.value)}
                              className="w-full px-2 py-1.5 rounded bg-surface border border-line text-fg focus:outline-none focus:border-brand"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-[10px] text-fg-3">Port *</label>
                            <input
                              type="number"
                              required={formImapEnabled}
                              value={formImapPort}
                              onChange={(e) => setFormImapPort(parseInt(e.target.value, 10) || 993)}
                              className="w-full px-2 py-1.5 rounded bg-surface border border-line text-fg focus:outline-none focus:border-brand"
                            />
                          </div>
                        </div>

                        {!formSameAsSmtp && (
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <label htmlFor="imap_mailbox_login" className="text-[10px] text-fg-3">IMAP Username</label>
                              <input
                                id="imap_mailbox_login"
                                name="imap_mailbox_login"
                                type="text"
                                autoComplete="section-imap username"
                                placeholder="you@yourdomain.com"
                                value={formImapUser}
                                onChange={(e) => setFormImapUser(e.target.value)}
                                className="w-full px-2 py-1.5 rounded bg-surface border border-line text-fg focus:outline-none focus:border-brand"
                              />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor="imap_mailbox_secret" className="text-[10px] text-fg-3">IMAP Password *</label>
                              <div className="relative">
                                <input
                                  id="imap_mailbox_secret"
                                  name="imap_mailbox_secret"
                                  type={showImapPassword ? 'text' : 'password'}
                                  required={formImapEnabled && !formSameAsSmtp}
                                  autoComplete="section-imap new-password"
                                  placeholder="••••••••••••••••"
                                  value={formImapPass}
                                  onChange={(e) => setFormImapPass(e.target.value)}
                                  className="w-full px-2 py-1.5 pr-8 rounded bg-surface border border-line text-fg focus:outline-none focus:border-brand"
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowImapPassword((prev) => !prev)}
                                  aria-label={showImapPassword ? 'Hide IMAP password' : 'Show IMAP password'}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-3 hover:text-fg"
                                >
                                  {showImapPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="p-2 rounded bg-warning/10 border border-warning/20 text-[11px] text-warning flex items-center gap-2">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 text-warning" />
                        <span>SMTP-only mode: Unibox &amp; auto-stop-on-reply require IMAP.</span>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="block text-fg-3 font-medium">Daily Send Limit</label>
                    <input
                      type="number"
                      min={1}
                      max={2000}
                      value={formDailyLimit}
                      onChange={(e) => setFormDailyLimit(parseInt(e.target.value, 10) || 30)}
                      className="w-24 px-3 py-1.5 rounded-lg bg-canvas border border-line text-fg focus:outline-none focus:border-brand"
                    />
                  </div>
                </div>
              )}

              </div>

              {/* Modal Actions */}
              <div className="shrink-0 px-4 py-3 flex items-center justify-end gap-2 border-t border-line bg-surface">
                <button
                  type="button"
                  onClick={closeConnectModal}
                  className="px-3.5 py-2 rounded-lg bg-canvas hover:bg-surface-2 border border-line text-fg font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 shadow-sm"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Verifying & Connecting...</span>
                    </>
                  ) : (
                    <span>
                      {selectedProvider === 'google_oauth'
                        ? 'Authorize with Google'
                        : selectedProvider === 'microsoft_oauth'
                        ? 'Sign in with Microsoft'
                        : 'Connect Account'}
                    </span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* DEDICATED GOOGLE ADMIN SETUP GUIDE MODAL                 */}
      {/* ======================================================== */}
      {isGoogleAdminModalOpen && (
        <div className="fixed inset-0 z-50 bg-scrim flex items-center justify-center p-4">
          <div className="w-full max-w-xl bg-surface border border-line rounded-xl shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 border-b border-line flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-brand" />
                <div>
                  <h3 className="text-sm font-semibold text-fg">Google Workspace Admin Console Whitelist Guide</h3>
                  <p className="text-xs text-fg-3">Grant ScalePods trusted OAuth API access in admin.google.com</p>
                </div>
              </div>
              <button
                onClick={() => setIsGoogleAdminModalOpen(false)}
                className="p-1 rounded text-fg-3 hover:text-fg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4 text-xs">
              <p className="text-fg-2 leading-relaxed">
                Google Workspace requires domain administrators to authorize third-party OAuth apps requesting sensitive Gmail scopes (<code className="text-brand">gmail.send</code>, <code className="text-brand">gmail.modify</code>). Follow this 2-minute setup to prevent <span className="text-danger font-mono">admin_policy_enforced</span> or <span className="text-danger font-mono">Access blocked</span> errors.
              </p>

              {/* Client ID Copy Box */}
              <div className="p-3.5 rounded-lg bg-canvas border border-line space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-fg text-xs flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-brand" />
                    ScalePods GCP OAuth Client ID
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(
                        gcpClientId || '443866872189-8jmv738kkjirlkt4ba4j0e326jh4u4as.apps.googleusercontent.com'
                      );
                      setCopiedGcpClientId(true);
                      setTimeout(() => setCopiedGcpClientId(false), 2000);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-surface-3 hover:bg-fg-4 text-fg text-[11px] font-medium transition-colors"
                  >
                    {copiedGcpClientId ? (
                      <>
                        <Check className="w-3 h-3 text-success" />
                        <span className="text-success">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy Client ID</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="p-2.5 rounded bg-surface border border-line font-mono text-[11px] text-brand select-all break-all leading-relaxed">
                  {gcpClientId || '443866872189-8jmv738kkjirlkt4ba4j0e326jh4u4as.apps.googleusercontent.com'}
                </div>
              </div>

              {/* Step by Step Cards */}
              <div className="space-y-2">
                <span className="font-semibold text-fg text-xs block">
                  Configuration Steps in Google Workspace Admin Console:
                </span>
                <div className="space-y-2 text-fg-3 text-[11px]">
                  <div className="p-2.5 rounded-lg bg-canvas border border-line flex items-start gap-2.5">
                    <span className="px-1.5 py-0.5 rounded bg-brand/10 text-brand border border-brand/20 font-mono font-bold text-[10px]">1</span>
                    <div>
                      <span className="text-fg font-medium">Open Google Admin: </span>
                      Log into <a href="https://admin.google.com/ac/owl/list?tab=apps" target="_blank" rel="noopener noreferrer" className="text-brand hover:underline inline-flex items-center gap-0.5">admin.google.com <ExternalLink className="w-2.5 h-2.5" /></a> using a Super Admin account.
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-line flex items-start gap-2.5">
                    <span className="px-1.5 py-0.5 rounded bg-brand/10 text-brand border border-brand/20 font-mono font-bold text-[10px]">2</span>
                    <div>
                      <span className="text-fg font-medium">Navigate to API Controls: </span>
                      In the left sidebar, click <span className="text-fg">Security</span> &rarr; <span className="text-fg">Access and data control</span> &rarr; <span className="text-fg">API controls</span>.
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-line flex items-start gap-2.5">
                    <span className="px-1.5 py-0.5 rounded bg-brand/10 text-brand border border-brand/20 font-mono font-bold text-[10px]">3</span>
                    <div>
                      <span className="text-fg font-medium">Manage Third-Party App Access: </span>
                      Under the <span className="text-fg">App access control</span> card, click <span className="text-fg">MANAGE THIRD-PARTY APP ACCESS</span>.
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-line flex items-start gap-2.5">
                    <span className="px-1.5 py-0.5 rounded bg-brand/10 text-brand border border-brand/20 font-mono font-bold text-[10px]">4</span>
                    <div>
                      <span className="text-fg font-medium">Add App by Client ID: </span>
                      Click <span className="text-fg">Configure new app</span> dropdown &rarr; select <span className="text-fg">OAuth App Name Or Client ID</span>.
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-line flex items-start gap-2.5">
                    <span className="px-1.5 py-0.5 rounded bg-brand/10 text-brand border border-brand/20 font-mono font-bold text-[10px]">5</span>
                    <div>
                      <span className="text-fg font-medium">Search & Select: </span>
                      Paste the Client ID copied above into the search field, click <span className="text-fg">Search</span>, and click <span className="text-fg">Select</span> on ScalePods.
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-line flex items-start gap-2.5">
                    <span className="px-1.5 py-0.5 rounded bg-brand/10 text-brand border border-brand/20 font-mono font-bold text-[10px]">6</span>
                    <div>
                      <span className="text-fg font-medium">Set to Trusted: </span>
                      Choose <span className="text-fg">All users</span>, then under Access to Google data, select <span className="text-success font-semibold">Trusted</span> (bypasses restricted scope blocks).
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-canvas border border-line flex items-start gap-2.5">
                    <span className="px-1.5 py-0.5 rounded bg-brand/10 text-brand border border-brand/20 font-mono font-bold text-[10px]">7</span>
                    <div>
                      <span className="text-fg font-medium">Save & Propagate: </span>
                      Click <span className="text-fg">Configure</span> / <span className="text-fg">Save</span>. Your inboxes can now be connected with 1-click Google OAuth!
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-line bg-canvas/50 flex items-center justify-between">
              <a
                href="https://admin.google.com/ac/owl/list?tab=apps"
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 rounded-lg bg-surface-3 hover:bg-fg-4 text-fg hover:text-fg font-medium text-xs inline-flex items-center gap-1.5 transition-colors"
              >
                <span>Open Google Admin Console</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>

              <button
                type="button"
                onClick={() => setIsGoogleAdminModalOpen(false)}
                className="px-4 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white font-medium text-xs transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* EDIT INBOX SIGNATURE & SENDER IDENTITY MODAL             */}
      {/* ======================================================== */}
      {signatureAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4">
          <div className="w-full max-w-lg rounded-xl border border-line bg-surface shadow-2xl animate-modal-enter">
            <div className="flex items-center justify-between px-5 py-4 border-b border-line">
              <div>
                <h3 className="text-sm font-semibold text-fg">Edit Inbox Signature & Identity</h3>
                <p className="text-[11px] text-fg-3 font-mono">{signatureAccount.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setSignatureAccount(null)}
                className="p-1.5 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSignature} className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-fg-3">
                    Sender First Name (<code className="text-fg-2">{`{{sender_first_name}}`}</code>)
                  </label>
                  <input
                    type="text"
                    value={senderFirstNameInput}
                    onChange={(e) => setSenderFirstNameInput(e.target.value)}
                    placeholder="Naveen"
                    className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg focus:outline-none focus:border-brand"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-fg-3">
                    Sender Last Name (<code className="text-fg-2">{`{{sender_name}}`}</code>)
                  </label>
                  <input
                    type="text"
                    value={senderLastNameInput}
                    onChange={(e) => setSenderLastNameInput(e.target.value)}
                    placeholder="R"
                    className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg focus:outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-fg-3">
                  Signature HTML / Text (<code className="text-fg-2">{`{{signature}}`}</code>)
                </label>
                <textarea
                  rows={5}
                  value={signatureHtmlInput}
                  onChange={(e) => setSignatureHtmlInput(e.target.value)}
                  placeholder={'Best,<br/>Naveen R<br/>Founder, ScalePods'}
                  className="w-full px-3 py-2 rounded-lg bg-surface-2 border border-line text-xs text-fg font-mono focus:outline-none focus:border-brand"
                />
                <p className="text-[11px] text-fg-3">
                  Automatically substituted whenever <code className="text-fg-2">{`{{signature}}`}</code> is used in campaign steps during multi-inbox rotation.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
                <button
                  type="button"
                  onClick={() => setSignatureAccount(null)}
                  className="px-3 py-1.5 rounded-lg border border-line text-xs text-fg-2 hover:text-fg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingSignature}
                  className="px-4 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {isSavingSignature && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Signature
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <AccountDetailsDrawer
        account={drawerAccount}
        trackingDomains={trackingDomains}
        syncScopeSupported={syncScopeSupported}
        workspaceRole={effectiveRole}
        onClose={() => setDrawerAccount(null)}
        onSaved={() => {
          setSuccessMsg('Account settings saved');
          fetchAccounts();
        }}
        onToggleActive={handleToggleActive}
      />

      <ConfirmDialog
        open={Boolean(confirmState)}
        onOpenChange={(open) => {
          if (!open) setConfirmState(null);
        }}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        onConfirm={async () => {
          if (confirmState) await confirmState.onConfirm();
        }}
      />
    </div>
  );
}
