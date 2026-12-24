'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  FileSpreadsheet,
  Globe,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ShieldCheck,
  X,
  UploadCloud,
  Sparkles,
  FileCheck2,
  Database,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, Checkbox, Select } from '@/components/email/ui';
import { ScalePodsMicroLoader } from '@/components/email/ui/animations';
import {
  autoMapImportHeaders,
  detectPasteFirstColumn,
  MAX_CUSTOM_VARIABLES,
  normalizeMessyPhone,
  splitFullName,
  parseLeadImportFile,
  STANDARD_LEAD_FIELDS,
} from '@/lib/email/lead-importer';
import { formatQuotaLimit, getQuotaProgressPercent, isUnlimitedQuota } from '@/lib/email/billing/format';

export interface LeadQuotaInfo {
  current_leads: number;
  max_leads: number;
  remaining_leads: number;
  plan_tier?: string;
}

export interface LeadQuotaPreviewInfo extends LeadQuotaInfo {
  existing_leads: number;
  attempted_new_leads: number;
  existing_emails: string[];
  exceeds_quota: boolean;
}

export interface LeadImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'campaign' | 'workspace';
  campaignId?: string;
  campaignName?: string;
  initialCreditBalance?: number | null;
  onToast?: (type: 'success' | 'error', message: string) => void;
  onImported?: (result: {
    imported: number;
    duplicates: number;
    blocked_dnc: number;
    invalid: number;
    leadIds?: string[];
    quota?: LeadQuotaInfo;
  }) => Promise<void> | void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function LeadImportModal({
  open,
  onOpenChange,
  mode,
  campaignId,
  campaignName,
  initialCreditBalance = null,
  onToast,
  onImported,
}: LeadImportModalProps) {
  const [tab, setTab] = useState<'csv' | 'sheets' | 'manual'>('csv');
  const [manualText, setManualText] = useState('');
  const [singleEmail, setSingleEmail] = useState('');
  const [singleFirstName, setSingleFirstName] = useState('');
  const [singleLastName, setSingleLastName] = useState('');
  const [singleCompany, setSingleCompany] = useState('');

  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvPreviewRows, setCsvPreviewRows] = useState<string[][]>([]);
  const [parsedImportRows, setParsedImportRows] = useState<string[][]>([]);
  const [importFileName, setImportFileName] = useState<string>('');
  const [importFileFormat, setImportFileFormat] = useState<string>('');
  const [importFileSize, setImportFileSize] = useState<number>(0);

  const [sheetUrl, setSheetUrl] = useState<string>('');
  const [isFetchingSheet, setIsFetchingSheet] = useState(false);
  const [csvColumnMap, setCsvColumnMap] = useState<Record<string, string>>({});

  const [isDragOver, setIsDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isParsingFile, setIsParsingFile] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const [isImporting, setIsImporting] = useState(false);
  const [verifyOnUpload, setVerifyOnUpload] = useState(false);
  const [creditBalance, setCreditBalance] = useState<number | null>(initialCreditBalance);
  // Credits per email check, from the server's price list ($0.00119 per check x markup x 100).
  const [verifyRate, setVerifyRate] = useState<number>(0.36);

  const [quotaInfo, setQuotaInfo] = useState<LeadQuotaInfo | null>(null);
  const [quotaPreview, setQuotaPreview] = useState<LeadQuotaPreviewInfo | null>(null);
  const [isCheckingQuota, setIsCheckingQuota] = useState(false);

  const [uploadProgress, setUploadProgress] = useState<{
    active: boolean;
    stage: string;
    percent: number;
  } | null>(null);

  const [uploadSummary, setUploadSummary] = useState<{
    imported: number;
    duplicates: number;
    blocked_dnc: number;
    invalid: number;
    total: number;
    error?: string;
  } | null>(null);

  const notify = (type: 'success' | 'error', message: string) => {
    onToast?.(type, message);
  };

  const fetchQuotaStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/email/workspace/quotas');
      const data = await res.json();
      if (res.ok && data.success) {
        setQuotaInfo({
          current_leads: data.current_leads,
          max_leads: data.max_leads,
          remaining_leads: data.remaining_leads,
          plan_tier: data.plan_tier,
        });
      }
    } catch {
      // ignore transient fetch errors
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setUploadProgress(null);
    setUploadSummary(null);
    setParseError(null);
    fetchQuotaStatus();
    fetch('/api/email/credits')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.wallet) setCreditBalance(d.wallet.balance);
        if (d.success && typeof d.rates?.email_verification === 'number') setVerifyRate(d.rates.email_verification);
      })
      .catch(() => {});
  }, [open, fetchQuotaStatus]);

  const applyParsedTable = (
    headers: string[],
    rows: string[][],
    sourceName: string,
    format = 'csv',
    sizeBytes = 0
  ) => {
    setCsvHeaders(headers);
    setParsedImportRows(rows);
    setCsvPreviewRows(rows.slice(0, 5));
    setImportFileName(sourceName);
    setImportFileFormat(format.toUpperCase());
    setImportFileSize(sizeBytes);
    setCsvColumnMap(autoMapImportHeaders(headers));
    setUploadSummary(null);
    setUploadProgress(null);
    setParseError(null);
  };

  const resetLoadedFile = () => {
    setCsvHeaders([]);
    setParsedImportRows([]);
    setCsvPreviewRows([]);
    setImportFileName('');
    setImportFileFormat('');
    setImportFileSize(0);
    setCsvColumnMap({});
    setQuotaPreview(null);
    setParseError(null);
    setUploadSummary(null);
    setUploadProgress(null);
  };

  const processSelectedFile = async (file: File) => {
    setIsParsingFile(true);
    setParseError(null);
    setUploadSummary(null);
    setUploadProgress(null);

    try {
      const buffer = await file.arrayBuffer();
      const parsed = await parseLeadImportFile({
        buffer,
        filename: file.name,
        mimeType: file.type,
      });

      applyParsedTable(
        parsed.headers,
        parsed.rows,
        file.name,
        parsed.detectedFormat,
        parsed.fileSizeBytes
      );
      notify('success', `Validated & parsed ${parsed.rowCount.toLocaleString()} rows (${parsed.detectedFormat.toUpperCase()}).`);
    } catch (err: any) {
      const msg = err?.message || 'Failed parsing uploaded file.';
      setParseError(msg);
      setCsvHeaders([]);
      setParsedImportRows([]);
      setCsvPreviewRows([]);
      setImportFileName('');
      setQuotaPreview(null);
      notify('error', msg);
    } finally {
      setIsParsingFile(false);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processSelectedFile(file);
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragOver(false);

    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    await processSelectedFile(file);
  };

  const handleLoadGoogleSheet = async () => {
    if (!sheetUrl.trim()) return;
    setIsFetchingSheet(true);
    setParseError(null);
    setUploadSummary(null);
    try {
      const res = await fetch('/api/email/leads/import-sheet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: sheetUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to fetch Google Sheet');
      }
      applyParsedTable(data.headers, data.rows, 'Google Sheet', 'SHEETS', 0);
      notify('success', `Loaded ${data.totalRows} rows from Google Sheets.`);
    } catch (err: any) {
      const msg = err?.message || 'Could not import Google Sheet';
      setParseError(msg);
      notify('error', msg);
    } finally {
      setIsFetchingSheet(false);
    }
  };

  const handleColumnMapChange = (header: string, nextTarget: string) => {
    setCsvColumnMap((prev) => {
      if (nextTarget === 'custom' && prev[header] !== 'custom') {
        const currentCustomCount = Object.values(prev).filter((v) => v === 'custom').length;
        if (currentCustomCount >= MAX_CUSTOM_VARIABLES) {
          notify('error', `Maximum of ${MAX_CUSTOM_VARIABLES} custom variables allowed per import.`);
          return prev;
        }
      }
      const updated: Record<string, string> = { ...prev };
      if ((STANDARD_LEAD_FIELDS as readonly string[]).includes(nextTarget)) {
        for (const key of Object.keys(updated)) {
          if (key !== header && updated[key] === nextTarget) {
            updated[key] = 'skip';
          }
        }
      }
      updated[header] = nextTarget;
      return updated;
    });
  };

  // Build normalized candidate leads from current tab inputs
  const candidateLeads = useMemo(() => {
    const out: Array<Record<string, any>> = [];
    const seen = new Set<string>();

    if (tab === 'manual') {
      if (singleEmail.trim() && singleEmail.includes('@')) {
        const clean = singleEmail.trim().toLowerCase();
        seen.add(clean);
        out.push({
          email: clean,
          first_name: singleFirstName.trim() || undefined,
          last_name: singleLastName.trim() || undefined,
          company: singleCompany.trim() || undefined,
        });
      }
      if (manualText.trim()) {
        const lines = manualText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        // WhatsApp-style lists start with the phone: "phone, name, company" (name split into first and last)
        if (detectPasteFirstColumn(manualText) === 'phone') {
          for (const line of lines) {
            const parts = line.split(/[,\t;|]/).map((p) => p.trim());
            const phone = normalizeMessyPhone(parts[0], '+91');
            if (!phone.ok || seen.has(phone.e164)) continue;
            seen.add(phone.e164);
            const name = splitFullName(parts[1]);
            out.push({
              phone: phone.e164,
              first_name: name.first_name || undefined,
              last_name: name.last_name || undefined,
              company: parts[2] || undefined,
            });
          }
          return out;
        }
        for (const line of lines) {
          const parts = line.split(/[,\t;|]/).map((p) => p.trim());
          const email = (parts[0] || '').toLowerCase();
          if (email && email.includes('@') && !seen.has(email)) {
            seen.add(email);
            out.push({
              email,
              first_name: parts[1] || undefined,
              last_name: parts[2] || undefined,
              company: parts[3] || undefined,
            });
          }
        }
      }
      return out;
    }

    const emailIdx = csvHeaders.findIndex((h) => csvColumnMap[h] === 'email');
    const phoneIdx = csvHeaders.findIndex((h) => csvColumnMap[h] === 'phone');
    if (emailIdx === -1 && phoneIdx === -1) return out;

    for (const parts of parsedImportRows) {
      const email = emailIdx === -1 ? '' : String(parts[emailIdx] || '').toLowerCase().trim();
      const phone = phoneIdx === -1 ? '' : String(parts[phoneIdx] || '').trim();
      const hasEmail = !!email && email.includes('@');
      // WhatsApp-only lead: no email, but a phone number (the server checks the number)
      const key = hasEmail ? email : phone.replace(/[^\d+]/g, '');
      if (!key || (!hasEmail && key.replace(/\D/g, '').length < 8) || seen.has(key)) continue;
      seen.add(key);

      const leadObj: Record<string, any> = hasEmail ? { email } : {};
      const customVars: Record<string, string> = {};

      csvHeaders.forEach((h, idx) => {
        const target = csvColumnMap[h] || 'skip';
        const val = parts[idx] ?? '';
        if (!val || target === 'skip' || target === 'email') return;
        if (['first_name', 'last_name', 'company', 'job_title', 'phone', 'website', 'country', 'state', 'city', 'timezone'].includes(target)) {
          leadObj[target] = val;
        } else if (target === 'custom') {
          const cleanKey = h
            .toLowerCase()
            .replace(/[^a-z0-9_]+/g, '_')
            .replace(/^_+|_+$/g, '');
          if (cleanKey) customVars[cleanKey] = val;
        }
      });

      // a single "Name" / "Full name" column mapped to first name: split it when there's no last name column
      const firstHeader = csvHeaders.find((h) => csvColumnMap[h] === 'first_name');
      if (
        firstHeader &&
        !leadObj.last_name &&
        /^(?:name|full_?name|contact_?name|lead_?name)$/.test(firstHeader.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')) &&
        typeof leadObj.first_name === 'string'
      ) {
        const split = splitFullName(leadObj.first_name);
        leadObj.first_name = split.first_name || undefined;
        if (split.last_name) leadObj.last_name = split.last_name;
      }
      if (Object.keys(customVars).length > 0) {
        leadObj.custom_variables = customVars;
      }
      out.push(leadObj);
    }

    return out;
  }, [tab, singleEmail, singleFirstName, singleLastName, singleCompany, manualText, csvHeaders, csvColumnMap, parsedImportRows]);

  // Preview deduplicated net-new lead count vs remaining workspace quota
  useEffect(() => {
    if (!open || candidateLeads.length === 0) {
      setQuotaPreview(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        setIsCheckingQuota(true);
        const res = await fetch('/api/email/workspace/quotas', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({ emails: candidateLeads.map((l) => l.email).filter(Boolean) }),
        });
        const data = await res.json();
        if (res.ok && data.success) {
          setQuotaPreview(data);
          setQuotaInfo({
            current_leads: data.current_leads,
            max_leads: data.max_leads,
            remaining_leads: data.remaining_leads,
            plan_tier: data.plan_tier,
          });
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          // fallback silently
        }
      } finally {
        setIsCheckingQuota(false);
      }
    }, 150);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, candidateLeads]);

  const executeImport = async (sliceToRemainingQuota = false) => {
    if (mode === 'campaign' && !campaignId) return;
    if (candidateLeads.length === 0) {
      setUploadSummary({
        imported: 0,
        duplicates: 0,
        blocked_dnc: 0,
        invalid: 0,
        total: 0,
        error:
          tab === 'manual'
            ? 'Please enter at least one valid email address.'
            : 'Please upload a file and map a column to Email *.',
      });
      return;
    }

    const customKeysCount = Object.values(csvColumnMap).filter((v) => v === 'custom').length;
    if (tab !== 'manual' && customKeysCount > MAX_CUSTOM_VARIABLES) {
      setUploadSummary({
        imported: 0,
        duplicates: 0,
        blocked_dnc: 0,
        invalid: 0,
        total: candidateLeads.length,
        error: `Maximum ${MAX_CUSTOM_VARIABLES} custom variables allowed.`,
      });
      return;
    }

    let payloadLeads = candidateLeads;
    if (sliceToRemainingQuota && quotaPreview) {
      const rem = Math.max(0, quotaPreview.remaining_leads);
      const existingSet = new Set((quotaPreview.existing_emails || []).map((e) => e.toLowerCase()));
      let takenNew = 0;
      payloadLeads = candidateLeads.filter((l) => {
        if (l.email && existingSet.has(String(l.email).toLowerCase())) return true;
        if (takenNew < rem) {
          takenNew++;
          return true;
        }
        return false;
      });
    }

    setUploadSummary(null);
    setIsImporting(true);
    setUploadProgress({
      active: true,
      stage: 'Checking duplicates & blocklist...',
      percent: 45,
    });

    try {
      const endpoint = mode === 'campaign' ? `/api/email/campaigns/${campaignId}/leads` : '/api/email/leads';
      const IMPORT_BATCH_SIZE = 500;
      const batches: any[][] = [];
      for (let i = 0; i < payloadLeads.length; i += IMPORT_BATCH_SIZE) {
        batches.push(payloadLeads.slice(i, i + IMPORT_BATCH_SIZE));
      }

      let totalImported = 0;
      let totalDuplicates = 0;
      let totalBlockedDnc = 0;
      let totalInvalid = 0;
      let totalSubmitted = 0;
      const allLeadIds: string[] = [];
      let lastData: any = null;

      for (let idx = 0; idx < batches.length; idx++) {
        const batch = batches[idx];
        const pct = Math.min(95, 45 + Math.round(((idx + 1) / Math.max(1, batches.length)) * 50));
        setUploadProgress({
          active: true,
          stage:
            batches.length > 1
              ? `Importing batch ${idx + 1} of ${batches.length} (${Math.min((idx + 1) * IMPORT_BATCH_SIZE, payloadLeads.length).toLocaleString()}/${payloadLeads.length.toLocaleString()} leads)...`
              : `Saving ${payloadLeads.length.toLocaleString()} leads...`,
          percent: pct,
        });

        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ leads: batch }),
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
          if (data.code === 'LEAD_QUOTA_EXCEEDED') {
            setQuotaInfo({
              current_leads: data.current_leads,
              max_leads: data.max_leads,
              remaining_leads: data.remaining_leads,
            });
          }
          setUploadProgress(null);
          setUploadSummary({
            imported: totalImported,
            duplicates: totalDuplicates,
            blocked_dnc: totalBlockedDnc,
            invalid: totalInvalid,
            total: payloadLeads.length,
            error: data.error || 'Failed to import leads',
          });
          return;
        }

        totalImported += data.imported || 0;
        totalDuplicates += data.duplicates || 0;
        totalBlockedDnc += data.blocked_dnc || 0;
        totalInvalid += data.invalid || 0;
        totalSubmitted += data.total_submitted || batch.length;
        if (Array.isArray(data.leadIds)) {
          allLeadIds.push(...data.leadIds);
        }
        lastData = data;
      }

      const summaryData = {
        ...(lastData || {}),
        imported: totalImported,
        duplicates: totalDuplicates,
        blocked_dnc: totalBlockedDnc,
        invalid: totalInvalid,
        total_submitted: totalSubmitted,
        leadIds: allLeadIds,
      };

      await Promise.all([
        summaryData.quota ? Promise.resolve() : fetchQuotaStatus(),
        Promise.resolve(onImported?.(summaryData)).catch(() => {}),
      ]);

      if (summaryData.quota) {
        setQuotaInfo(summaryData.quota);
      }

      setUploadProgress({
        active: false,
        stage: `Saved ${payloadLeads.length.toLocaleString()} leads`,
        percent: 100,
      });
      setUploadSummary({
        imported: totalImported,
        duplicates: totalDuplicates,
        blocked_dnc: totalBlockedDnc,
        invalid: totalInvalid,
        total: totalSubmitted || payloadLeads.length,
      });

      notify(
        'success',
        `Added ${totalImported} leads (${totalDuplicates} duplicates skipped, ${totalBlockedDnc} blocked)`
      );

      setManualText('');
      setSingleEmail('');
      setSingleFirstName('');
      setSingleLastName('');
      setSingleCompany('');
      setCsvHeaders([]);
      setCsvPreviewRows([]);
      setParsedImportRows([]);
      setImportFileName('');
      setImportFileFormat('');
      setCsvColumnMap({});
      setQuotaPreview(null);

      if (verifyOnUpload && allLeadIds.length > 0) {
        try {
          const verRes = await fetch('/api/email/verification/jobs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              leadIds: allLeadIds,
              ...(campaignId ? { campaignId } : {}),
            }),
          });
          const verData = await verRes.json();
          if (verRes.ok && verData.success) {
            if (typeof verData.balanceAfter === 'number') {
              setCreditBalance(verData.balanceAfter);
            }
            window.dispatchEvent(new CustomEvent('scalepods:data-mutated'));
            notify(
              'success',
              verData.alreadyVerified
                ? 'Imported leads were already verified in the last 30 days (0 cr).'
                : `Started Reoon verification (${verData.summary?.creditsCharged ?? 0} cr)...`
            );
          } else if (verRes.status === 402 || verData.code === 'INSUFFICIENT_CREDITS') {
            notify(
              'error',
              `Insufficient workspace credits (${verData.requiredCredits ?? 0} cr required, ${verData.availableCredits ?? 0} cr available). Visit Billing to top up.`
            );
          }
        } catch {
          // non-fatal
        }
      }
    } catch (err: any) {
      setUploadProgress(null);
      setUploadSummary({
        imported: 0,
        duplicates: 0,
        blocked_dnc: 0,
        invalid: 0,
        total: payloadLeads.length,
        error: err?.message || 'Network error importing leads',
      });
    } finally {
      setIsImporting(false);
    }
  };

  const quotaUsedPct =
    quotaInfo ? getQuotaProgressPercent(quotaInfo.current_leads, quotaInfo.max_leads) : 0;

  const isUnlimitedLeads = Boolean(quotaInfo && isUnlimitedQuota(quotaInfo.max_leads));
  const isQuotaBlockedAll = Boolean(quotaInfo && !isUnlimitedLeads && quotaInfo.remaining_leads === 0 && (quotaPreview ? quotaPreview.attempted_new_leads > 0 : candidateLeads.length > 0));
  const isShortfallSliceable = Boolean(
    quotaPreview &&
      !isUnlimitedLeads &&
      quotaPreview.exceeds_quota &&
      quotaPreview.remaining_leads > 0
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl" showCloseButton={false}>
        <DialogHeader className="flex flex-row items-center justify-between gap-3">
          <div>
            <DialogTitle>
              {tab === 'manual'
                ? 'Enter Leads Manually'
                : tab === 'sheets'
                ? 'Import from Google Sheets'
                : mode === 'campaign'
                ? `Add Leads${campaignName ? ` · ${campaignName}` : ''}`
                : 'Import Workspace Leads'}
            </DialogTitle>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setTab('csv');
                setParseError(null);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                tab === 'csv'
                  ? 'bg-brand/15 text-brand border border-brand/30'
                  : 'text-fg-3 hover:text-fg'
              }`}
            >
              Upload File
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('sheets');
                setParseError(null);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                tab === 'sheets'
                  ? 'bg-brand/15 text-brand border border-brand/30'
                  : 'text-fg-3 hover:text-fg'
              }`}
            >
              Google Sheets
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('manual');
                setParseError(null);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                tab === 'manual'
                  ? 'bg-brand/15 text-brand border border-brand/30'
                  : 'text-fg-3 hover:text-fg'
              }`}
            >
              Enter Manually
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="p-1 rounded-md text-fg-3 hover:text-fg ml-1"
              aria-label="Close Add Leads modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </DialogHeader>

        {/* Scrollable Middle Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {/* Live Workspace Lead Quota Meter */}
          {quotaInfo && (
            <div className="rounded-xl bg-surface border border-tint/[0.08] px-3.5 py-2.5 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                <span className="flex items-center gap-1.5 text-fg-2 font-medium">
                  <Database className="w-3.5 h-3.5 text-brand" />
                  <span>
                    Workspace Lead Quota:{' '}
                    <strong className="text-fg">
                      {quotaInfo.current_leads.toLocaleString()} / {formatQuotaLimit(quotaInfo.max_leads)}
                    </strong>{' '}
                    used
                  </span>
                </span>
                <span
                  className={`font-mono text-[11px] font-medium ${
                    isUnlimitedLeads
                      ? 'text-success'
                      : quotaInfo.remaining_leads === 0
                      ? 'text-danger'
                      : quotaUsedPct >= 85
                      ? 'text-warning'
                      : 'text-success'
                  }`}
                >
                  {isUnlimitedLeads ? 'Unlimited' : `${quotaInfo.remaining_leads.toLocaleString()} remaining`}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-surface-2 border border-tint/[0.06] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    quotaInfo.remaining_leads === 0
                      ? 'bg-rose-500'
                      : quotaUsedPct >= 85
                      ? 'bg-amber-500'
                      : 'bg-brand'
                  }`}
                  style={{ width: `${quotaUsedPct}%` }}
                />
              </div>
            </div>
          )}

          {tab === 'manual' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-fg-3 mb-1.5">
                  Single Lead Quick Add
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <input
                    type="email"
                    placeholder="email@company.com"
                    value={singleEmail}
                    onChange={(e) => setSingleEmail(e.target.value)}
                    className="bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-fg focus:outline-none focus:border-brand"
                  />
                  <input
                    type="text"
                    placeholder="First Name"
                    value={singleFirstName}
                    onChange={(e) => setSingleFirstName(e.target.value)}
                    className="bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-fg focus:outline-none focus:border-brand"
                  />
                  <input
                    type="text"
                    placeholder="Last Name"
                    value={singleLastName}
                    onChange={(e) => setSingleLastName(e.target.value)}
                    className="bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-fg focus:outline-none focus:border-brand"
                  />
                  <input
                    type="text"
                    placeholder="Company"
                    value={singleCompany}
                    onChange={(e) => setSingleCompany(e.target.value)}
                    className="bg-surface-2 border border-tint/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-fg focus:outline-none focus:border-brand"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-fg-3 mb-1.5">
                  Bulk Paste (One per line: <code className="text-fg-2">email, first_name, last_name, company</code>, or for
                  WhatsApp <code className="text-fg-2">phone, full name, company</code>. Numbers without a country code are read as India, +91.)
                </label>
                <textarea
                  rows={6}
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                  placeholder={
                    'alex.rivera@acme.io, Alex, Rivera, Acme Corp\npriya.nair@northstar.in, Priya, Nair, Northstar Labs\nhttps://linkedin.com/in/dev-patel, Dev, Patel, CloudScale'
                  }
                  className="w-full bg-surface-2 border border-tint/[0.08] rounded-lg p-3 text-xs text-fg focus:outline-none focus:border-brand leading-relaxed"
                />
              </div>
            </div>
          )}

          {tab === 'sheets' && (
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-surface-2 border border-tint/[0.08] space-y-2.5">
                <label className="block text-xs font-medium text-fg">
                  Google Sheets Share Link
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={sheetUrl}
                    onChange={(e) => {
                      setSheetUrl(e.target.value);
                      if (parseError) setParseError(null);
                    }}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="flex-1 bg-canvas border border-tint/[0.08] rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-brand"
                  />
                  <button
                    type="button"
                    disabled={isFetchingSheet || !sheetUrl.trim()}
                    onClick={handleLoadGoogleSheet}
                    className="px-3.5 py-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {isFetchingSheet ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Globe className="w-3.5 h-3.5" />
                    )}
                    Load Sheet
                  </button>
                </div>
                <p className="text-[11px] text-fg-3">
                  In Google Sheets: Share &rarr; General access &rarr; Anyone with the link (Viewer)
                </p>

                {parseError && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-xs text-danger flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-semibold text-danger">Could not load Google Sheet</div>
                      <div className="leading-relaxed">{parseError}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'csv' && (
            <div className="space-y-3">
              {/* Animated GPU-composited Drag & Drop Zone */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => !isParsingFile && fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !isParsingFile) {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragEnter={handleDragEnter}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`group relative rounded-xl border-2 border-dashed p-6 text-center cursor-pointer select-none transition-all duration-200 will-change-transform ${
                  isDragOver
                    ? 'border-brand bg-brand/10 scale-[1.01]'
                    : 'border-tint/[0.14] bg-surface hover:bg-surface-2 hover:border-brand/50'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.tsv,.txt,.xlsx,.xls,.ods,.json,text/csv,text/tab-separated-values,text/plain,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.oasis.opendocument.spreadsheet"
                  onChange={handleFileInputChange}
                  className="hidden"
                  data-testid="lead-import-file-input"
                />

                <div
                  className={`mx-auto mb-2.5 w-11 h-11 rounded-xl flex items-center justify-center border transition-transform duration-200 will-change-transform ${
                    isDragOver
                      ? 'bg-brand/20 border-brand/50 -translate-y-1.5 scale-105 text-brand'
                      : 'bg-surface-2 border-tint/[0.08] group-hover:-translate-y-0.5 text-brand'
                  }`}
                >
                  {isParsingFile ? (
                    <RefreshCw className="w-5 h-5 animate-spin text-brand" />
                  ) : isDragOver ? (
                    <Sparkles className="w-5 h-5" />
                  ) : (
                    <UploadCloud className="w-5 h-5" />
                  )}
                </div>

                <div className="text-xs font-semibold text-fg">
                  {isParsingFile
                    ? 'Inspecting file signature & parsing rows...'
                    : isDragOver
                    ? 'Release to validate & inspect file'
                    : 'Drag & drop spreadsheet here, or click to browse'}
                </div>

                <div className="text-[11px] text-fg-3 mt-1">
                  CSV, TSV, TXT, XLSX, XLS, ODS, JSON · Max 15 MB
                </div>
              </div>

              {/* Validated Loaded File Chip */}
              {importFileName && parsedImportRows.length > 0 && (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-surface-2 border border-success/25 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileCheck2 className="w-4 h-4 text-success shrink-0" />
                    <span className="px-1.5 py-0.5 rounded bg-brand/20 border border-brand/30 text-[10px] font-mono font-semibold text-brand shrink-0">
                      {importFileFormat || 'FILE'}
                    </span>
                    <span className="font-medium text-fg truncate">{importFileName}</span>
                    {importFileSize > 0 && (
                      <span className="text-fg-3 font-mono text-[11px] shrink-0">
                        ({formatFileSize(importFileSize)})
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-[11px] text-success font-medium tabular-nums">
                      {parsedImportRows.length.toLocaleString()} rows
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        resetLoadedFile();
                      }}
                      className="p-1 rounded-md text-fg-3 hover:text-danger hover:bg-tint/[0.04]"
                      aria-label="Remove selected file"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Explicit Magic-Byte / Format Validation Error Banner */}
              {parseError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-danger/10 border border-danger/40 text-xs text-danger flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-semibold text-danger">File Rejected</div>
                    <div>{parseError}</div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Shared Smart Column Mapper for Upload / Google Sheets */}
          {(tab === 'csv' || tab === 'sheets') && csvHeaders.length > 0 && (() => {
            const customCount = Object.values(csvColumnMap).filter((v) => v === 'custom').length;
            return (
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-fg">
                    Column Mapping ({csvHeaders.length} columns)
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full border text-[11px] tabular-nums font-medium ${
                      customCount >= MAX_CUSTOM_VARIABLES
                        ? 'bg-warning/15 border-warning/30 text-warning'
                        : 'bg-surface-2 border-tint/[0.08] text-fg-2'
                    }`}
                  >
                    Custom Variables: {customCount} / {MAX_CUSTOM_VARIABLES}
                  </span>
                </div>

                <div className="border border-tint/[0.08] rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                      <tr>
                        <th className="px-3 py-2 font-medium">Source Column</th>
                        <th className="px-3 py-2 font-medium">Sample Value</th>
                        <th className="px-3 py-2 font-medium">Map To</th>
                        <th className="px-3 py-2 font-medium text-right">Quick Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-tint/[0.06]">
                      {csvHeaders.map((header, idx) => {
                        const mapped = csvColumnMap[header] || 'skip';
                        return (
                          <tr key={header} className="bg-surface">
                            <td className="px-3 py-2 font-medium text-fg truncate max-w-[180px]">
                              {header}
                            </td>
                            <td className="px-3 py-2 text-fg-3 truncate max-w-[160px]">
                              {csvPreviewRows[0]?.[idx] || '-'}
                            </td>
                            <td className="px-3 py-2 w-48">
                              <Select
                                value={mapped}
                                onValueChange={(val) => handleColumnMapChange(header, val)}
                                options={[
                                  { value: 'email', label: 'Email *' },
                                  { value: 'first_name', label: 'First Name' },
                                  { value: 'last_name', label: 'Last Name' },
                                  { value: 'company', label: 'Company' },
                                  { value: 'job_title', label: 'Job Title' },
                                  { value: 'phone', label: 'Phone' },
                                  { value: 'website', label: 'Website' },
                                  { value: 'country', label: 'Country' },
                                  { value: 'state', label: 'State / Region' },
                                  { value: 'city', label: 'City' },
                                  { value: 'timezone', label: 'Timezone' },
                                  { value: 'custom', label: 'Custom Variable' },
                                  { value: 'skip', label: 'Do Not Import' },
                                ]}
                              />
                            </td>
                            <td className="px-3 py-2 text-right">
                              {mapped === 'skip' ? (
                                <button
                                  type="button"
                                  disabled={customCount >= MAX_CUSTOM_VARIABLES}
                                  onClick={() => handleColumnMapChange(header, 'custom')}
                                  className="px-2 py-1 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-brand/40 text-[11px] text-fg-2 hover:text-fg disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                                >
                                  + Custom Var
                                </button>
                              ) : mapped === 'custom' ? (
                                <button
                                  type="button"
                                  onClick={() => handleColumnMapChange(header, 'skip')}
                                  className="text-[11px] text-fg-3 hover:text-danger"
                                >
                                  Skip
                                </button>
                              ) : (
                                <span className="text-[10px] text-success font-medium">Mapped</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* Explicit Workspace Lead Quota Shortfall Notice */}
          {quotaPreview && quotaPreview.exceeds_quota && (
            <div
              role="alert"
              className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                quotaPreview.remaining_leads === 0
                  ? 'bg-danger/10 border-danger/40 text-danger'
                  : 'bg-warning/10 border-warning/40 text-warning'
              }`}
            >
              <AlertTriangle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  quotaPreview.remaining_leads === 0 ? 'text-danger' : 'text-warning'
                }`}
              />
              <div className="space-y-1">
                <div className="font-semibold">
                  {quotaPreview.remaining_leads === 0
                    ? 'Workspace Lead Quota Exhausted'
                    : 'Quota Limit Notice — Partial Import Available'}
                </div>
                {quotaPreview.remaining_leads === 0 ? (
                  <div>
                    Workspace lead limit reached ({quotaPreview.current_leads.toLocaleString()} /{' '}
                    {formatQuotaLimit(quotaPreview.max_leads)}). Remove unused leads or upgrade your
                    plan to import more.
                  </div>
                ) : (
                  <div>
                    This file contains{' '}
                    <strong>{quotaPreview.attempted_new_leads.toLocaleString()}</strong> new leads
                    {quotaPreview.existing_leads > 0
                      ? ` (${quotaPreview.existing_leads.toLocaleString()} already in workspace)`
                      : ''}
                    , but your workspace has{' '}
                    <strong>{quotaPreview.remaining_leads.toLocaleString()}</strong> lead slots
                    remaining ({quotaPreview.current_leads.toLocaleString()} /{' '}
                    {formatQuotaLimit(quotaPreview.max_leads)} used).
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Verify Emails Before Sending Card */}
          {!(uploadSummary && !uploadSummary.error) && tab !== 'manual' && parsedImportRows.length > 0 && (() => {
            const cost = Math.round(parsedImportRows.length * verifyRate * 100) / 100;
            const avail = creditBalance ?? 0;
            const hasEnough = creditBalance === null || avail >= cost;
            return (
              <div className="p-3.5 rounded-xl border border-tint/[0.08] bg-surface-2 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-success mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-fg">
                        Check emails on upload
                      </div>
                      <ul className="mt-1 space-y-0.5 text-[11px] text-fg-3">
                        <li>• Prevents high bounce rates &amp; protects domain reputation</li>
                        <li>• Avoids automatic campaign pauses from invalid/disposable addresses</li>
                        <li>• Improves primary inbox placement across Google &amp; Microsoft</li>
                      </ul>
                    </div>
                  </div>
                  <Checkbox
                    checked={verifyOnUpload && hasEnough}
                    disabled={!hasEnough}
                    onCheckedChange={(v) => setVerifyOnUpload(Boolean(v))}
                  />
                </div>
                <div className="flex items-center justify-between pt-1.5 border-t border-tint/[0.06] text-[11px] tabular-nums">
                  <span className="text-fg-2">
                    {verifyRate.toLocaleString()} credits per lead · Total:{' '}
                    <strong className="text-fg">{cost.toLocaleString()} credits</strong>{' '}
                    <span className="text-fg-3">
                      (Available: {creditBalance !== null ? creditBalance.toLocaleString() : '...'} credits)
                    </span>
                  </span>
                  {!hasEnough && (
                    <span className="text-danger font-medium">Insufficient credits</span>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Multi-Stage Lead Upload Progress Bar & Summary */}
          {uploadProgress && (
            <div className="p-3.5 rounded-xl bg-surface-2 border border-tint/[0.08] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-fg flex items-center gap-2">
                  {uploadProgress.active ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-brand" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-success" />
                  )}
                  <span>{uploadProgress.stage}</span>
                </span>
                <span className="font-mono text-fg-3">{uploadProgress.percent}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-canvas border border-line overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    uploadProgress.percent === 100 ? 'bg-emerald-500' : 'bg-brand-solid'
                  }`}
                  style={{ width: `${uploadProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {uploadSummary && (
            <div
              className={`p-3.5 rounded-xl border text-xs ${
                uploadSummary.error
                  ? 'bg-danger/10 border-danger/30 text-danger'
                  : 'bg-success/10 border-success/30 text-success'
              }`}
            >
              {uploadSummary.error ? (
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-danger shrink-0" />
                  <span>{uploadSummary.error}</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-fg">Upload Complete:</span>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-success/15 text-success border border-success/30 whitespace-nowrap">
                      Added: {uploadSummary.imported.toLocaleString()}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-surface-3 text-fg-2 border border-line whitespace-nowrap">
                      Skipped Duplicates: {uploadSummary.duplicates.toLocaleString()}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-danger/15 text-danger border border-danger/30 whitespace-nowrap">
                      On your blocklist: {uploadSummary.blocked_dnc.toLocaleString()}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="px-3.5 py-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] text-xs text-fg-2 hover:text-fg transition-colors"
          >
            {uploadSummary && !uploadSummary.error ? 'Done' : 'Cancel'}
          </button>

          {uploadSummary && !uploadSummary.error ? (
            <button
              type="button"
              onClick={() => {
                setUploadProgress(null);
                setUploadSummary(null);
              }}
              className="px-4 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium transition-colors"
            >
              Add More Leads
            </button>
          ) : isShortfallSliceable && quotaPreview ? (
            <button
              type="button"
              onClick={() => executeImport(true)}
              disabled={isImporting || isCheckingQuota}
              className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              {isImporting && <ScalePodsMicroLoader variant="thinking" size={14} />}
              <span>Import First {quotaPreview.remaining_leads.toLocaleString()} Leads</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => executeImport(false)}
              disabled={
                isImporting ||
                isCheckingQuota ||
                isQuotaBlockedAll ||
                candidateLeads.length === 0 ||
                (tab !== 'manual' && !Object.values(csvColumnMap).includes('email'))
              }
              className="px-4 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover text-white text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isImporting && <ScalePodsMicroLoader variant="thinking" size={14} />}
              <span>
                Import {candidateLeads.length > 0 ? `${candidateLeads.length.toLocaleString()} ` : ''}Leads
              </span>
            </button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
