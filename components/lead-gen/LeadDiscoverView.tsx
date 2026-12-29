'use client';

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Award,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Cpu,
  DollarSign,
  Download,
  ExternalLink,
  Factory,
  FileJson,
  Filter,
  Globe,
  GraduationCap,
  History,
  Languages,
  Layers,
  Linkedin,
  Lock,
  Mail,
  MapPin,
  Phone,
  Play,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  TrendingUp,
  User,
  UserCheck,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { InfoHoverCard } from '@/components/email/ui/InfoHoverCard';
import { DarkSelect } from '@/components/lead-gen/DarkSelect';
import { PROVIDER_PRICING, ProviderBadge, ProviderLogo } from '@/components/lead-gen/ProviderBadge';
import {
  estimateRunCredits,
  isSearchFeeProvider,
  maxRunCredits,
  maxSearchFeeCredits,
  searchFeeCredits,
  SEARCH_FEE_PEOPLE,
  type SearchFeeProvider,
} from '@/lib/lead-gen/pricing';
import { CreditChange } from '@/components/lead-gen/CreditChange';
import { PastSearches } from '@/components/lead-gen/PastSearches';
import { mergeLeadBatches, mergeProviderRuns, seenKeysOf } from '@/lib/lead-gen/merge';
import { MAX_RUN_LEADS, MAX_SEARCH_PAGE, PAGEABLE_PROVIDERS, RUN_BATCH_SIZE } from '@/lib/lead-gen/filter-resolver';
import { formatDiscoveredLeadsCsv, formatDiscoveredLeadsJson } from '@/lib/lead-gen/export';
import { sanitizeIcpFilters } from '@/lib/lead-gen/filter-resolver';
import {
  describeProviderCoverage,
  filtersIgnoredByAll,
  unmappedHunterLocations,
  unreadableFilterText,
} from '@/lib/lead-gen/provider-coverage';
import { providerName } from '@/lib/lead-gen/messages';
import { DISCOVERED_LEAD_FIELDS, findCampaignVariablesNeedingMapping } from '@/lib/lead-gen/field-mapping';
import { buildPreviewLinks } from '@/lib/lead-gen/preview-links';
import { asCleanString } from '@/lib/lead-gen/taxonomy';
import type {
  CanonicalCompanyType,
  EmailStatusFilter,
  LeadGenProviderId,
  NormalizedLead,
  RevealMode,
  SeniorityLevel,
  WaterfallDiscoveryResult,
} from '@/lib/lead-gen/types';
import { CreditCoin } from '@/components/platform/credit-coin';

interface CampaignOption {
  id: string;
  name: string;
  status: string;
}

type QuickFilter = 'all' | 'enriched' | 'email_ready' | 'phone_ready';
type SortOption = 'relevance' | 'enriched_first' | 'company_size' | 'name_asc';

const ALL_LIVE_PROVIDERS: Array<{ id: LeadGenProviderId; label: string; hint: string }> = [
  { id: 'apollo', label: 'Apollo', hint: 'Large B2B people database. Free preview. Emails and phones.' },
  { id: 'hunter', label: 'Hunter', hint: 'Finds companies, then work emails at them. Free preview. No phones.' },
  { id: 'pdl', label: 'PDL', hint: 'People Data Labs: detailed profiles. No free preview, so Preview skips it.' },
  { id: 'prospeo', label: 'Prospeo', hint: 'Verified emails and mobiles. No free preview.' },
  { id: 'forager', label: 'Forager', hint: 'Work emails and phones. No free preview.' },
];

const REVEAL_MODES: Array<{ id: RevealMode; label: string }> = [
  { id: 'preview', label: 'Preview only' },
  { id: 'email_only', label: 'Reveal emails' },
  { id: 'phone_only', label: 'Reveal phones' },
  { id: 'email_and_phone', label: 'Emails and phones' },
];

const RUN_STATUS_LABEL: Record<string, string> = {
  success: '',
  partial: '',
  rate_limited: 'busy',
  circuit_open: 'paused',
  error: 'not searched',
  skipped: 'no new leads',
};

const SENIORITY_OPTIONS: Array<{ id: SeniorityLevel; label: string }> = [
  { id: 'founder', label: 'Founder' },
  { id: 'owner', label: 'Owner' },
  { id: 'c_suite', label: 'C-Suite' },
  { id: 'vp', label: 'VP' },
  { id: 'director', label: 'Director' },
  { id: 'manager', label: 'Manager' },
  { id: 'senior', label: 'Senior' },
];

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function formatRefreshedMonth(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function isLeadEnriched(lead: NormalizedLead): boolean {
  const hasRealEmail = Boolean(lead.email && !lead.email.startsWith('preview+'));
  return Boolean(hasRealEmail || lead.phone || lead.enriched || lead.enriched_at);
}

function isPdlEmailMasked(lead: NormalizedLead): boolean {
  return (
    lead.source_provider?.toLowerCase() === 'pdl' &&
    !(lead.email && !lead.email.startsWith('preview+')) &&
    (Boolean(lead.is_obfuscated_contact) ||
      Boolean(lead.raw_metadata?.is_obfuscated_contact) ||
      lead.access_tier === 'pdl_starter_masked' ||
      typeof lead.raw_payload?.work_email === 'boolean' ||
      !lead.email)
  );
}

function isPdlPhoneMasked(lead: NormalizedLead): boolean {
  return (
    lead.source_provider?.toLowerCase() === 'pdl' &&
    !lead.phone &&
    (Boolean(lead.is_obfuscated_contact) ||
      Boolean(lead.raw_metadata?.is_obfuscated_contact) ||
      lead.access_tier === 'pdl_starter_masked' ||
      typeof lead.raw_payload?.mobile_phone === 'boolean' ||
      Boolean(lead.has_phone_available))
  );
}

function getLeadTierMeta(lead: NormalizedLead): {
  label: string;
  tone: 'emerald' | 'amber' | 'orange' | 'violet' | 'indigo';
} {
  if (lead.record_kind === 'company') {
    return { label: 'Company Profile (0 cr)', tone: 'amber' };
  }
  if (isLeadEnriched(lead)) {
    const by = lead.enriched_by ? ` via ${lead.enriched_by.toUpperCase()}` : '';
    return { label: `Enriched ✓${by}`, tone: 'emerald' };
  }
  const prov = (lead.source_provider || '').toLowerCase();
  if (prov === 'pdl') {
    if (isPdlEmailMasked(lead)) {
      return { label: 'PDL · Contacts hidden', tone: 'violet' };
    }
    return { label: 'PDL', tone: 'indigo' };
  }
  if (prov === 'hunter') {
    return { label: 'Hunter Preview', tone: 'orange' };
  }
  if (prov === 'prospeo') {
    return { label: 'Prospeo Preview', tone: 'emerald' };
  }
  if (prov === 'forager') {
    return { label: 'Forager Preview', tone: 'indigo' };
  }
  return { label: 'Apollo Preview', tone: 'amber' };
}

function getTierBadgeClasses(tone: 'emerald' | 'amber' | 'orange' | 'violet' | 'indigo') {
  switch (tone) {
    case 'emerald':
      return 'bg-success/15 text-success border-success/30';
    case 'orange':
      return 'bg-orange-500/15 text-warning border-orange-500/30';
    case 'violet':
      return 'bg-violet-500/15 text-violet2 border-brand/30';
    case 'indigo':
      return 'bg-brand/15 text-brand border-brand/30';
    default:
      return 'bg-warning/15 text-warning border-warning/30';
  }
}

function parseSizeLowerBound(lead: NormalizedLead): number {
  if (typeof lead.employee_count === 'number') return lead.employee_count;
  const s = asCleanString(lead.company_size);
  if (!s) return 0;
  const match = s.match(/\d+/);
  return match ? Number(match[0]) : 0;
}

function assignStableIds(leads: NormalizedLead[]): NormalizedLead[] {
  return leads.map((l, idx) => ({
    ...l,
    id:
      l.id ||
      l.reveal_handle ||
      `${l.source_provider}:${l.email || l.linkedin_url || l.full_name}:${l.domain}:${idx}`,
  }));
}

interface LeadResultRowProps {
  lead: NormalizedLead;
  rowId: string;
  checked: boolean;
  copiedKey: string | null;
  onToggle: (id: string) => void;
  onInspect: (id: string) => void;
  onCopy: (key: string, value: string, toast?: string) => void;
}

const LeadResultRow = memo(function LeadResultRow({
  lead,
  rowId,
  checked,
  copiedKey,
  onToggle,
  onInspect,
  onCopy,
}: LeadResultRowProps) {
  const refreshedLabel = formatRefreshedMonth(lead.last_refreshed_at || lead.availability?.last_refreshed_at);
  const avail = lead.availability;
  const isCompanyOnly = lead.record_kind === 'company';
  const cleanLocation = asCleanString(lead.location);
  const pdlMasked = isPdlEmailMasked(lead);
  const hasRealEmail = Boolean(lead.email && !lead.email.startsWith('preview+'));
  const websiteHref = lead.website || (lead.domain ? `https://${lead.domain}` : null);

  return (
    <tr
      onClick={() => onInspect(rowId)}
      className="hover:bg-tint/[0.03] cursor-pointer transition-colors"
    >
      <td className="py-2.5 px-3" onClick={(e) => e.stopPropagation()}>
        <SelectBox checked={checked} onToggle={() => onToggle(rowId)} label={`Select ${lead.full_name}`} />
      </td>

      {/* Contact / Company */}
      <td className="py-2.5 px-3 max-w-[230px]">
        <div className="font-medium text-fg truncate flex items-center gap-1.5">
          {isCompanyOnly ? (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning/15 text-[10px] text-warning shrink-0">
              <Building2 className="w-2.5 h-2.5" />
              <span>Company</span>
            </span>
          ) : null}
          <span className="truncate">{lead.full_name}</span>
          {!isCompanyOnly && isLeadEnriched(lead) && (
            <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" aria-label="Enriched" />
          )}
          {lead.decision_maker && (
            <span title="Verified Decision Maker" className="text-warning shrink-0">
              <Award className="w-3.5 h-3.5" />
            </span>
          )}
        </div>
        <div className="text-[11px] text-fg-3 truncate mt-0.5">
          {isCompanyOnly
            ? `${lead.contacts_count ?? lead.company_email_counts?.personal ?? 0} personal emails available`
            : asCleanString(lead.title) || '—'}
        </div>
      </td>

      {/* Organization & Size */}
      <td className="py-2.5 px-3 max-w-[210px]">
        <div className="text-fg truncate">{asCleanString(lead.company) || '—'}</div>
        {lead.domain || lead.company_size || lead.annual_revenue ? (
          <div className="text-[11px] text-fg-3 truncate tabular-nums">
            {[
              asCleanString(lead.domain),
              lead.employee_count != null
                ? `${lead.employee_count} emp`
                : asCleanString(lead.company_size)
                ? `${lead.company_size} emp`
                : null,
              asCleanString(lead.annual_revenue),
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1 mt-0.5">
            {avail?.has_industry && (
              <span className="px-1.5 py-0.2 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-3">
                Industry ✓
              </span>
            )}
            {avail?.has_employee_count && (
              <span className="px-1.5 py-0.2 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-3">
                Headcount ✓
              </span>
            )}
            {avail?.has_revenue && (
              <span className="px-1.5 py-0.2 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-3">
                Revenue ✓
              </span>
            )}
            {refreshedLabel && (
              <span className="px-1.5 py-0.2 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-3">
                {refreshedLabel}
              </span>
            )}
          </div>
        )}
      </td>

      {/* Location */}
      <td className="py-2.5 px-3 text-fg-3 max-w-[155px]">
        {cleanLocation ? (
          <span className="truncate block text-fg-2">{cleanLocation}</span>
        ) : avail?.has_city || avail?.has_state || avail?.has_country ? (
          <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-3 whitespace-nowrap">
            Location ✓
          </span>
        ) : (
          <span>—</span>
        )}
      </td>

      {/* Contact & Channels Icon Strip + Unlocked Values */}
      <td className="py-2.5 px-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-col gap-1.5">
          {/* Icon Strip */}
          <div className="flex items-center gap-1.5">
            {/* Mail Status Icon */}
            <span
              title={
                hasRealEmail
                  ? `Email unlocked: ${lead.email}`
                  : isCompanyOnly
                  ? `${lead.contacts_count ?? 0} personal emails available to pull`
                  : lead.has_email_available
                  ? 'Email ready to reveal'
                  : 'Email preview'
              }
              className={`inline-flex items-center justify-center w-5 h-5 rounded border ${
                hasRealEmail
                  ? 'bg-success/15 border-success/35 text-success'
                  : lead.has_email_available
                  ? 'bg-warning/10 border-warning/30 text-warning'
                  : 'bg-surface-2 border-tint/[0.06] text-fg-4'
              }`}
            >
              <Mail className="w-3 h-3" />
            </span>

            {/* Phone Status Icon */}
            <span
              title={
                lead.phone
                  ? `Phone unlocked: ${lead.phone}`
                  : lead.phone_status === 'pending'
                  ? 'Apollo phone lookup pending'
                  : lead.has_phone_available
                  ? 'Direct phone available'
                  : 'Phone unavailable'
              }
              className={`inline-flex items-center justify-center w-5 h-5 rounded border ${
                lead.phone
                  ? 'bg-success/15 border-success/35 text-success'
                  : lead.has_phone_available || lead.phone_status === 'pending'
                  ? 'bg-warning/10 border-warning/30 text-warning'
                  : 'bg-surface-2 border-tint/[0.06] text-fg-4'
              }`}
            >
              <Phone className="w-3 h-3" />
            </span>

            {/* LinkedIn Link Icon */}
            {lead.linkedin_url && (
              <a
                href={lead.linkedin_url}
                target="_blank"
                rel="noreferrer"
                title="Open LinkedIn Profile"
                className="inline-flex items-center justify-center w-5 h-5 rounded border bg-brand/10 border-brand/30 text-brand hover:border-brand"
              >
                <Linkedin className="w-3 h-3" />
              </a>
            )}

            {/* Website Link Icon */}
            {websiteHref && (
              <a
                href={websiteHref}
                target="_blank"
                rel="noreferrer"
                title={`Open ${lead.domain || 'Website'}`}
                className="inline-flex items-center justify-center w-5 h-5 rounded border bg-surface-2 border-tint/[0.1] text-fg-2 hover:text-fg"
              >
                <Globe className="w-3 h-3" />
              </a>
            )}

            {/* Twitter / Facebook / Github Indicators */}
            {(lead.twitter_url || lead.company_twitter_url) && (
              <a
                href={lead.twitter_url || lead.company_twitter_url || '#'}
                target="_blank"
                rel="noreferrer"
                title="Open X / Twitter"
                className="inline-flex items-center justify-center w-5 h-5 rounded border bg-surface-2 border-tint/[0.1] text-[10px] text-fg-2 hover:text-fg"
              >
                𝕏
              </a>
            )}
            {lead.facebook_url && (
              <a
                href={lead.facebook_url}
                target="_blank"
                rel="noreferrer"
                title="Open Facebook"
                className="inline-flex items-center justify-center w-5 h-5 rounded border bg-surface-2 border-tint/[0.1] text-[10px] text-fg-2 hover:text-fg"
              >
                fb
              </a>
            )}

            {lead.email_confidence != null && lead.email_confidence >= 80 && (
              <span
                title={`Verification confidence: ${lead.email_confidence}%`}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-success/10 text-[10px] text-success"
              >
                <ShieldCheck className="w-2.5 h-2.5" />
                <span>{lead.email_confidence}%</span>
              </span>
            )}
          </div>

          {lead.already_owned && (
            <span className="inline-block w-fit px-1.5 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-3">
              Already in your leads · not charged
            </span>
          )}
          {/* Unlocked Contact Values or Crisp Status */}
          {hasRealEmail ? (
            <div className="inline-flex items-center gap-1 text-[11px] text-success">
              <span className="truncate max-w-[185px]">{lead.email}</span>
              <button
                type="button"
                onClick={() => onCopy(`row-email-${rowId}`, lead.email, 'Email copied')}
                className="text-fg-3 hover:text-fg p-0.5"
                aria-label="Copy email"
              >
                {copiedKey === `row-email-${rowId}` ? (
                  <Check className="w-3 h-3 text-success" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            </div>
          ) : (
            <span
              className={`inline-block w-fit px-1.5 py-0.5 rounded border text-[10px] ${
                pdlMasked
                  ? 'bg-violet-500/10 border-brand/25 text-violet2'
                  : 'bg-surface-2 border-tint/[0.08] text-fg-3'
              }`}
            >
              {isCompanyOnly
                ? 'Pull contacts via Inspect'
                : pdlMasked
                ? 'Contacts Masked · Unlock'
                : lead.has_email_available
                ? 'Preview · Email Ready'
                : 'Preview'}
            </span>
          )}

          {lead.phone ? (
            <div className="inline-flex items-center gap-1 text-[11px] text-success">
              <span>{lead.phone}</span>
              <button
                type="button"
                onClick={() => onCopy(`row-phone-${rowId}`, lead.phone!, 'Phone copied')}
                className="text-fg-3 hover:text-fg p-0.5"
                aria-label="Copy phone"
              >
                {copiedKey === `row-phone-${rowId}` ? (
                  <Check className="w-3 h-3 text-success" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            </div>
          ) : lead.phone_status === 'pending' ? (
            <span className="inline-block w-fit px-1.5 py-0.5 rounded bg-warning/10 text-[10px] text-warning">
              Phone Pending
            </span>
          ) : null}
        </div>
      </td>

      {/* Provider */}
      <td className="py-2.5 px-3 whitespace-nowrap">
        <div className="flex items-center gap-1.5">
          <ProviderBadge provider={lead.source_provider} />
          {lead.enriched_by && lead.enriched_by !== lead.source_provider && (
            <span className="px-1.5 py-0.5 rounded bg-success/10 text-[10px] text-success">
              +{lead.enriched_by}
            </span>
          )}
        </div>
      </td>

      {/* Inspect Action */}
      <td className="py-2.5 px-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={() => onInspect(rowId)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-brand/40 text-[11px] text-brand transition-colors"
        >
          <Code2 className="w-3 h-3" />
          <span>Inspect</span>
        </button>
      </td>
    </tr>
  );
});

export function LeadDiscoverView() {
  // Natural Language AI Filter Bar
  const [nlPrompt, setNlPrompt] = useState(
    'Founders and CEOs at private real estate companies in US, 51-200 employees, verified email'
  );
  const [parsingNl, setParsingNl] = useState(false);
  const [nlStatusMsg, setNlStatusMsg] = useState<string | null>(null);

  // Primary ICP Filters
  const [titlesRaw, setTitlesRaw] = useState('founder, ceo');
  const [excludeTitlesRaw, setExcludeTitlesRaw] = useState('');
  const [seniorities, setSeniorities] = useState<SeniorityLevel[]>(['founder', 'c_suite']);
  const [locationsRaw, setLocationsRaw] = useState('United States');
  const [keywordsRaw, setKeywordsRaw] = useState('real estate');
  const [industriesRaw, setIndustriesRaw] = useState('');
  const [companySize, setCompanySize] = useState('51-200');
  const [companyType, setCompanyType] = useState<CanonicalCompanyType | ''>('private');
  const [emailStatus, setEmailStatus] = useState<EmailStatusFilter | ''>('verified');
  const [targetCount, setTargetCount] = useState(10);
  const [mode, setMode] = useState<'live' | 'mock'>('live');
  const [revealMode, setRevealMode] = useState<RevealMode>('preview');
  const [enabledProviders, setEnabledProviders] = useState<Record<string, boolean>>({
    apollo: true,
    hunter: true,
    pdl: true,
    // These bill just for searching, so they are opt-in.
    prospeo: false,
    forager: false,
  });
  // Which providers have their keys on the server; unknown until it answers.
  const [configured, setConfigured] = useState<Record<string, boolean> | null>(null);
  const [missing, setMissing] = useState<{ settings: Record<string, string[]>; admin: boolean; server: string; misnamed: string[] }>({ settings: {}, admin: false, server: 'the server', misnamed: [] });
  const [balance, setBalance] = useState<number | null>(null);
  const [unsupported, setUnsupported] = useState<string[]>([]);
  const [runProgress, setRunProgress] = useState<{ found: number; target: number } | null>(null);
  const stopRunRef = useRef(false);

  // Secondary More Filters Accordion
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [departmentsRaw, setDepartmentsRaw] = useState('');
  const [excludeKeywordsRaw, setExcludeKeywordsRaw] = useState('');
  const [companyLocationsRaw, setCompanyLocationsRaw] = useState('');
  const [companyNamesRaw, setCompanyNamesRaw] = useState('');
  const [companyDomainsRaw, setCompanyDomainsRaw] = useState('');
  const [technologiesRaw, setTechnologiesRaw] = useState('');
  const [revenueRange, setRevenueRange] = useState('');
  const [fundingStage, setFundingStage] = useState('');
  const [yearFoundedMin, setYearFoundedMin] = useState('');
  const [yearFoundedMax, setYearFoundedMax] = useState('');

  // Direct Preview Platform Selector & Action Toasts
  const previewPlatform = 'all' as const;
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [previewToast, setPreviewToast] = useState<string | null>(null);

  // Table Local Filter & Sort State
  const [tableSearch, setTableSearch] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('relevance');

  // Company Pull Count (1, 3, 5, 10) + Breakdown Stats
  const [domainContactLimit, setDomainContactLimit] = useState<number>(5);
  const [expansionStats, setExpansionStats] = useState<{
    companiesFound: number;
    contactsPulled: number;
    domainsExpanded: number;
    creditsUsed: number;
  } | null>(null);

  // Execution & Results State
  const [searching, setSearching] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [pollingPhone, setPollingPhone] = useState(false);
  const [enrichActionType, setEnrichActionType] = useState<'email_only' | 'phone_only' | 'email_and_phone'>('email_only');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const [result, setResult] = useState<WaterfallDiscoveryResult | null>(null);
  // "Find more": which batch is on screen, the search it belongs to, and whether the last batch was empty.
  const [searchPage, setSearchPage] = useState(1);
  const [lastSearchSig, setLastSearchSig] = useState<string | null>(null);
  const [noMoreResults, setNoMoreResults] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // People Data Labs loads the next batch from a bookmark it sent with the last one.
  const [pdlCursor, setPdlCursor] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [campaigns, setCampaigns] = useState<CampaignOption[]>([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [listTag, setListTag] = useState<string>('');
  // Campaign {{variables}} that saved leads wouldn't fill, and the field chosen for each.
  const [campaignVars, setCampaignVars] = useState<string[]>([]);
  const [fieldMap, setFieldMap] = useState<Record<string, string>>({});
  const [providerLeadRates, setProviderLeadRates] = useState<
    Partial<Record<'apollo' | 'hunter' | 'pdl' | 'prospeo' | 'forager', number>> | undefined
  >(undefined);

  const [searchRates, setSearchRates] = useState<Partial<Record<SearchFeeProvider, number>> | undefined>(undefined);
  const [lastCharge, setLastCharge] = useState<{ used: number; before: number; after: number } | null>(null);
  /** Shows what a run cost against the balance it started with. */
  const noteCharge = useCallback((used: number, before: number | null) => {
    if (before === null || !Number.isFinite(used)) return;
    const spent = Math.round(used * 100) / 100;
    setLastCharge({ used: spent, before, after: Math.round((before - spent) * 100) / 100 });
  }, []);

  const refreshCredits = useCallback(async () => {
    try {
      const res = await fetch('/api/email/credits', { cache: 'no-store' });
      const json = res.ok ? await res.json() : null;
      if (json?.rates?.lead && typeof json.rates.lead === 'object') setProviderLeadRates(json.rates.lead);
      if (json?.rates?.search && typeof json.rates.search === 'object') setSearchRates(json.rates.search);
      if (typeof json?.wallet?.balance === 'number') setBalance(json.wallet.balance);
    } catch {
      /* the server still checks credits before a search */
    }
  }, []);

  useEffect(() => {
    void refreshCredits();
    fetch('/api/lead-gen/providers', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json?.configured) setConfigured(json.configured);
        if (json?.missing) setMissing({ settings: json.missing, admin: Boolean(json.admin), server: String(json.server || 'the server'), misnamed: json.misnamed || [] });
      })
      .catch(() => {});
  }, [refreshCredits]);

  useEffect(() => {
    setCampaignVars([]);
    setFieldMap({});
    if (!selectedCampaignId) return;
    const ctrl = new AbortController();
    fetch(`/api/email/campaigns/${encodeURIComponent(selectedCampaignId)}`, { cache: 'no-store', signal: ctrl.signal })
      .then((r) => r.json())
      .then((json) => {
        const steps = Array.isArray(json?.campaign?.steps) ? json.campaign.steps : [];
        setCampaignVars(findCampaignVariablesNeedingMapping(steps));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [selectedCampaignId]);

  // Live-synced Slide-over Drawer by ID
  const [inspectedLeadId, setInspectedLeadId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<'details' | 'raw'>('details');

  const inspectedLead = useMemo(
    () => (result?.leads || []).find((l) => l.id === inspectedLeadId) ?? null,
    [result?.leads, inspectedLeadId]
  );

  useEffect(() => {
    let active = true;
    fetch('/api/email/campaigns', { cache: 'no-store' })
      .then((r) => r.json())
      .then((json) => {
        if (!active) return;
        const rows = Array.isArray(json?.campaigns) ? json.campaigns : Array.isArray(json) ? json : [];
        setCampaigns(
          rows.map((c: any) => ({
            id: String(c.id),
            name: String(c.name || 'Untitled'),
            status: String(c.status || 'draft'),
          }))
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const canonicalFilters = useMemo(
    () =>
      sanitizeIcpFilters({
        titles: titlesRaw,
        excludeTitles: excludeTitlesRaw,
        seniorities,
        departments: departmentsRaw,
        personLocations: locationsRaw,
        companyLocations: companyLocationsRaw,
        industries: industriesRaw,
        keywords: keywordsRaw,
        excludeKeywords: excludeKeywordsRaw,
        companyNames: companyNamesRaw,
        companyDomains: companyDomainsRaw,
        companySize,
        companyType: companyType || undefined,
        technologies: technologiesRaw,
        revenueRange,
        fundingStage,
        yearFoundedMin: yearFoundedMin ? Number(yearFoundedMin) : undefined,
        yearFoundedMax: yearFoundedMax ? Number(yearFoundedMax) : undefined,
        emailStatus: emailStatus ? [emailStatus] : undefined,
        revealMode,
        limit: targetCount,
      }),
    [
      titlesRaw,
      excludeTitlesRaw,
      seniorities,
      departmentsRaw,
      locationsRaw,
      companyLocationsRaw,
      industriesRaw,
      keywordsRaw,
      excludeKeywordsRaw,
      companyNamesRaw,
      companyDomainsRaw,
      companySize,
      companyType,
      technologiesRaw,
      revenueRange,
      fundingStage,
      yearFoundedMin,
      yearFoundedMax,
      emailStatus,
      revealMode,
      targetCount,
    ]
  );

  const previewLinks = useMemo(
    () => buildPreviewLinks(canonicalFilters, previewPlatform),
    [canonicalFilters, previewPlatform]
  );

  const selectedProviderOrder = useMemo<LeadGenProviderId[]>(
    () =>
      ALL_LIVE_PROVIDERS.filter((p) => enabledProviders[p.id] && configured?.[p.id] !== false).map((p) => p.id),
    [enabledProviders, configured]
  );
  const noProvider = mode === 'live' && selectedProviderOrder.length === 0;
  /** How many this Search will try to bring back. */
  const runTarget = Math.min(MAX_RUN_LEADS, Math.max(1, Math.floor(targetCount) || 1));

  const coverageNotes = useMemo(
    () => (mode === 'live' ? describeProviderCoverage(canonicalFilters, selectedProviderOrder) : []),
    [mode, canonicalFilters, selectedProviderOrder]
  );
  const unusedFilters = useMemo(
    () => (mode === 'live' ? filtersIgnoredByAll(canonicalFilters, selectedProviderOrder) : []),
    [mode, canonicalFilters, selectedProviderOrder]
  );
  const unreadableFilters = useMemo(
    () => (mode === 'live' ? unreadableFilterText(canonicalFilters) : []),
    [mode, canonicalFilters]
  );
  const hunterUnmapped = useMemo(
    () => (mode === 'live' ? unmappedHunterLocations(canonicalFilters, selectedProviderOrder) : []),
    [mode, canonicalFilters, selectedProviderOrder]
  );

  // Costs are shown for the number typed, even past what one search can bring back.
  const costCount = Math.max(1, Math.floor(targetCount) || 1);
  const cost = useMemo(() => {
    if (mode === 'mock' || noProvider) return null;
    const base = estimateRunCredits(selectedProviderOrder, revealMode, costCount, providerLeadRates);
    const reveals = maxRunCredits(selectedProviderOrder, revealMode, costCount, providerLeadRates);
    const perLead = maxRunCredits(selectedProviderOrder, revealMode, 1, providerLeadRates);
    const search = maxSearchFeeCredits(selectedProviderOrder, revealMode, costCount, searchRates);
    return {
      max: Math.round((reveals + search) * 100) / 100,
      reveals,
      search,
      perLead,
      skipped: base.skipped,
    };
  }, [mode, noProvider, selectedProviderOrder, revealMode, costCount, providerLeadRates, searchRates]);
  const shortfall = cost && balance !== null && cost.max > balance ? cost : null;
  const affordable = useMemo(() => {
    if (!shortfall) return 0;
    // The largest limit whose worst case, searches included, fits the balance.
    let lo = 0;
    let hi = costCount;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const total = shortfall.perLead * mid + maxSearchFeeCredits(selectedProviderOrder, revealMode, mid, searchRates);
      if (total <= (balance || 0)) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }, [shortfall, costCount, balance, selectedProviderOrder, revealMode, searchRates]);

  /** The most one reveal can cost with this provider, its fallbacks included. Null when it can't. */
  const revealCost = useCallback(
    (id: LeadGenProviderId, reveal: RevealMode) => {
      const n = maxRunCredits([id], reveal, 1, providerLeadRates);
      return n > 0 ? n : null;
    },
    [providerLeadRates]
  );
  /** "7.5 cr" or "4.68 to 10.2 cr" per lead, for the providers turned on. */
  const perLeadLabel = useCallback(
    (reveal: RevealMode) => {
      const rates = selectedProviderOrder
        .map((id) => revealCost(id, reveal))
        .filter((n): n is number => typeof n === 'number');
      if (!rates.length) return 'not offered';
      const lo = Math.min(...rates);
      const hi = Math.max(...rates);
      return lo === hi ? `up to ${hi} cr each` : `up to ${lo} to ${hi} cr each`;
    },
    [selectedProviderOrder, revealCost]
  );
  /** Providers turned on whose search gives no contact details and is paid per page. */
  const paidSearchProviders = selectedProviderOrder.filter(isSearchFeeProvider);
  /** The most Enrich can cost for what is ticked, at each lead's own provider and its fallbacks. */
  const enrichCost = useMemo(() => {
    const total = (result?.leads || [])
      .filter((l) => {
        if (!selectedIds.has(l.id!)) return false;
        const email = Boolean(l.email && !l.email.startsWith('preview+') && !l.is_obfuscated_contact);
        return (enrichActionType !== 'phone_only' && !email) || (enrichActionType !== 'email_only' && !l.phone);
      })
      .slice(0, 50)
      .reduce((sum, lead) => {
        const own = lead.source_provider.toLowerCase();
        const via = (['hunter', 'pdl', 'prospeo', 'forager'].includes(own) ? own : 'apollo') as LeadGenProviderId;
        const contacts = lead.record_kind === 'company' ? domainContactLimit : 1;
        return sum + maxRunCredits([via], enrichActionType, contacts, providerLeadRates);
      }, 0);
    return Math.round(total * 100) / 100;
  }, [result?.leads, selectedIds, enrichActionType, domainContactLimit, providerLeadRates]);
  const skippedReasons = (cost?.skipped || []).map((id) =>
    id === 'pdl' && revealMode === 'preview'
      ? "People Data Labs is left out of Preview, because it charges for every person it returns. Choose emails or phones to use it."
      : id === 'hunter'
        ? 'Hunter is left out, because it has no phone numbers.'
        : `${providerName(id)} can't do this, so it is left out.`
  );
  /** The most revealing this one lead can cost, for its button. */
  const revealPrice = useCallback(
    (lead: NormalizedLead, reveal: RevealMode) => {
      const own = lead.source_provider.toLowerCase();
      const via = (['hunter', 'pdl', 'prospeo', 'forager'].includes(own) ? own : 'apollo') as LeadGenProviderId;
      return `up to ${maxRunCredits([via], reveal, 1, providerLeadRates)} cr`;
    },
    [providerLeadRates]
  );
  const pricingRows = useMemo(
    () =>
      ALL_LIVE_PROVIDERS.map((p) => {
        const fee = searchFeeCredits(p.id, searchRates);
        const email = revealCost(p.id, 'email_only');
        const phone = revealCost(p.id, 'phone_only');
        return {
          label: p.label,
          value: [
            fee && isSearchFeeProvider(p.id) ? `${fee} cr per ${SEARCH_FEE_PEOPLE[p.id]}` : '',
            email ? `Email up to ${email} cr` : '',
            phone ? `Phone up to ${phone} cr` : 'No phone',
          ]
            .filter(Boolean)
            .join(' · '),
        };
      }),
    [revealCost, searchRates]
  );

  const copyValue = useCallback((key: string, value: string, toastMessage?: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
    if (toastMessage) {
      setPreviewToast(toastMessage);
      setTimeout(() => setPreviewToast(null), 3500);
    }
  }, []);

  const handleInspect = useCallback((id: string) => {
    setInspectedLeadId(id);
    setDrawerTab('details');
  }, []);

  const toggleOne = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  async function handleGenerateFromNl() {
    if (!nlPrompt.trim()) return;
    setParsingNl(true);
    setErrorMsg(null);
    setNlStatusMsg(null);
    setUnsupported([]);

    try {
      const res = await fetch('/api/lead-gen/parse-nl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: nlPrompt,
          platform: previewPlatform,
          limit: runTarget,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok || !json.filters) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }

      const f = json.filters;
      setTitlesRaw((f.titles || []).join(', '));
      setExcludeTitlesRaw((f.excludeTitles || []).join(', '));
      setSeniorities(Array.isArray(f.seniorities) ? f.seniorities : []);
      setDepartmentsRaw((f.departments || []).join(', '));
      setLocationsRaw((f.personLocations || []).join(', '));
      setCompanyLocationsRaw((f.companyLocations || []).join(', '));
      setIndustriesRaw((f.industries || []).join(', '));
      setKeywordsRaw((f.keywords || []).join(', '));
      setExcludeKeywordsRaw((f.excludeKeywords || []).join(', '));
      setCompanyNamesRaw((f.companyNames || []).join(', '));
      setCompanyDomainsRaw((f.companyDomains || []).join(', '));
      setCompanySize(f.companySize || '');
      setCompanyType(f.companyType || '');
      setTechnologiesRaw((f.technologies || []).join(', '));
      setRevenueRange(f.revenueRange || '');
      setFundingStage(f.fundingStage || '');
      setYearFoundedMin(f.yearFoundedMin ? String(f.yearFoundedMin) : '');
      setYearFoundedMax(f.yearFoundedMax ? String(f.yearFoundedMax) : '');
      setEmailStatus(Array.isArray(f.emailStatus) && f.emailStatus[0] ? f.emailStatus[0] : '');
      if (f.revealMode) setRevealMode(f.revealMode);
      // Keep the limit on screen unless the description names a number.
      if (typeof f.limit === 'number' && /\b\d[\d,]*\s+(leads|contacts|people|prospects)\b|\b(find|get|pull|show|give me)\s+(me\s+)?\d/i.test(nlPrompt)) {
        setTargetCount(f.limit);
      }
      setUnsupported(Array.isArray(json.unsupported) ? json.unsupported : []);

      setNlStatusMsg(
        json.model === 'heuristic'
          ? 'Filters filled in with a basic keyword match. Check them before searching.'
          : 'Filters filled in from your description. Check them before searching.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to parse natural-language filters');
    } finally {
      setParsingNl(false);
    }
  }

  const currentSearchSig = useMemo(
    () => JSON.stringify({ mode, canonicalFilters, providers: mode === 'live' ? selectedProviderOrder : null }),
    [mode, canonicalFilters, selectedProviderOrder]
  );
  const canPage =
    mode === 'mock' ||
    selectedProviderOrder.some((id) => PAGEABLE_PROVIDERS.includes(id) || (id === 'pdl' && Boolean(pdlCursor)));

  // A free preview search is stopped by cancelling the request. A paid search is asked to
  // stop instead: it finishes the lead it is on, keeps every lead already paid for, and
  // returns them, so nothing that was charged is lost. It can be resumed later.
  const searchAbortRef = useRef<AbortController | null>(null);
  const paidSearchRefRef = useRef<string | null>(null);
  const [stopping, setStopping] = useState(false);
  // A paid search that stopped (here or earlier) and can carry on.
  const [resumableSearch, setResumableSearch] = useState<{
    jobId: string;
    found: number;
    leftToReveal: number;
    leads?: NormalizedLead[];
    fromEarlier: boolean;
  } | null>(null);

  useEffect(() => {
    if (mode !== 'live') return;
    const ctrl = new AbortController();
    fetch('/api/lead-gen/resumable', { cache: 'no-store', signal: ctrl.signal })
      .then((r) => r.json())
      .then((json) => {
        const s = json?.search;
        if (!s?.job_id) return;
        const leads = Array.isArray(s.leads) ? s.leads : [];
        setResumableSearch((cur) =>
          cur ?? { jobId: s.job_id, found: leads.length, leftToReveal: Number(s.left_to_reveal) || 0, leads, fromEarlier: true }
        );
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [mode]);

  async function handleStopSearch() {
    // No further batches, whatever happens to the one in flight.
    stopRunRef.current = true;
    const ref = paidSearchRefRef.current;
    if (!ref) {
      searchAbortRef.current?.abort();
      return;
    }
    setStopping(true);
    try {
      await fetch('/api/lead-gen/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchRef: ref }),
      });
    } catch {
      setStopping(false);
    }
  }

  function showEarlierSearch() {
    if (!resumableSearch?.leads) return;
    const leads = assignStableIds(resumableSearch.leads);
    setResult({
      job_id: resumableSearch.jobId,
      persisted: true,
      status: 'stopped',
      target_count: leads.length,
      leads_found: leads.length,
      duplicates_skipped: 0,
      leads,
      provider_runs: [],
    });
    setSelectedIds(new Set(leads.map((l) => l.id!)));
    setInspectedLeadId(null);
    setNoMoreResults(true);
    setLastSearchSig(null);
    setResumableSearch({ ...resumableSearch, leads: undefined, fromEarlier: false });
  }

  async function dismissEarlierSearch() {
    const jobId = resumableSearch?.jobId;
    setResumableSearch(null);
    if (!jobId) return;
    fetch('/api/lead-gen/resumable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId, action: 'dismiss' }),
    }).catch(() => {});
  }

  /** One request to the server. A paid one can be stopped by its reference. */
  async function requestSearch(body: Record<string, any>, paid: boolean) {
    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      const searchRef = paid ? crypto.randomUUID() : null;
      paidSearchRefRef.current = searchRef;
      try {
        const res = await fetch('/api/lead-gen/search', {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, ...(searchRef ? { searchRef } : {}) }),
        });
        const json = await res.json().catch(() => ({}));
        // A long run can reach the per-minute limit; wait and carry on.
        if (res.status === 429 && attempt < 4 && !stopRunRef.current) {
          await new Promise((r) => setTimeout(r, 15_000));
          if (!stopRunRef.current) continue;
        }
        if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
        return json;
      } finally {
        if (searchAbortRef.current === ctrl) searchAbortRef.current = null;
        if (paidSearchRefRef.current === searchRef) paidSearchRefRef.current = null;
      }
    }
  }

  async function handleSearch(nextPage: number = 1, resumeJobId?: string) {
    const isMore = nextPage > 1 && !resumeJobId;
    const isPaid = mode === 'live' && (Boolean(resumeJobId) || revealMode !== 'preview');
    // Carrying on a run that is still on screen keeps the batches it already brought back.
    const keepShown = isMore || (Boolean(resumeJobId) && resumableSearch?.fromEarlier === false);
    const before = keepShown && result ? result.leads : [];
    const want = runTarget;
    const batched = mode === 'live' && !resumeJobId && want > RUN_BATCH_SIZE;
    stopRunRef.current = false;
    setStopping(false);
    if (isMore) setLoadingMore(true);
    else setSearching(true);
    setErrorMsg(null);
    setBannerMsg(null);
    if (!isMore) setExpansionStats(null);
    if (!isMore) setResumableSearch(null);

    let collected: NormalizedLead[] = before;
    let added = 0;
    let duplicates = 0;
    let runs: WaterfallDiscoveryResult['provider_runs'] = [];
    let cursor = isMore ? pdlCursor : null;
    let page = nextPage;
    let stopReason: string | null = null;
    let resumableJob: string | null = null;
    let skipped: string[] = [];
    const balanceBefore = mode === 'live' ? balance : null;
    let spent = 0;
    if (mode === 'live') setLastCharge(null);

    try {
      let resume = resumeJobId;
      // New people from the batch being run, counted across its pauses.
      let fromThisBatch = 0;
      while (true) {
        const left = want - added;
        const json: any = await requestSearch(
          resume
            ? { mode, ...canonicalFilters, targetCount: Math.min(200, want), resumeJobId: resume }
            : {
                mode,
                ...canonicalFilters,
                targetCount: Math.min(left, batched ? RUN_BATCH_SIZE : 200),
                providerOrder: mode === 'live' ? selectedProviderOrder : undefined,
                page,
                ...(batched ? { batchSize: RUN_BATCH_SIZE, remaining: left } : {}),
                // People already on screen are skipped before anything is paid for them again.
                ...(collected.length ? { exclude: seenKeysOf(collected) } : {}),
                ...(page > 1 && cursor ? { pdlScrollToken: cursor } : {}),
              },
          isPaid
        );
        spent += Number(json.creditsCharged || 0);
        const batch = assignStableIds(Array.isArray(json.leads) ? json.leads : []);
        // A resumed search returns everything its job found, replacing what it sent before.
        const jobIds = new Set(batch.map((l) => l.id));
        const base = resume ? collected.filter((l) => !jobIds.has(l.id)) : collected;
        const merged = mergeLeadBatches(base, batch);
        const newOnes = merged.leads.length - collected.length;
        added += newOnes;
        fromThisBatch += newOnes;
        duplicates += merged.duplicates;
        collected = merged.leads;
        runs = mergeProviderRuns(runs, json.provider_runs || []);
        if (Array.isArray(json.skippedForPaging)) skipped = json.skippedForPaging;
        // Keep the old bookmark when this batch never reached PDL; it still marks where PDL left off.
        if (json.next_cursors && Object.prototype.hasOwnProperty.call(json.next_cursors, 'pdl')) {
          cursor = typeof json.next_cursors.pdl === 'string' ? json.next_cursors.pdl : null;
        }
        setResult({ ...json, leads: collected, leads_found: collected.length, provider_runs: runs });
        setSelectedIds((prev) => {
          const next = isMore || resume || page > nextPage ? new Set(prev) : new Set<string>();
          for (const l of batch) next.add(l.id!);
          return next;
        });
        setRunProgress({ found: added, target: want });

        stopReason = json.stopReason || (json.stopped ? 'user' : null);
        resumableJob = json.stopped && json.resumable ? json.job_id : null;
        // A pause so the request isn't cut off: carry the same search on.
        if (stopReason === 'time' && resumableJob && !stopRunRef.current) {
          resume = resumableJob;
          continue;
        }
        resume = undefined;
        if (!batched || stopReason || stopRunRef.current || fromThisBatch === 0 || added >= want) break;
        if (page >= MAX_SEARCH_PAGE) break;
        page += 1;
        fromThisBatch = 0;
      }

      if (!isMore) {
        setInspectedLeadId(null);
        setNoMoreResults(false);
        // A resumed search ran with its saved filters, so Find more can't continue it.
        setLastSearchSig(resumeJobId ? null : currentSearchSig);
      } else {
        setNoMoreResults(added === 0);
      }
      setPdlCursor(cursor);
      setSearchPage(page);

      const plural = (n: number) => `${n.toLocaleString()} lead${n === 1 ? '' : 's'}`;
      const chargedFor = spent > 0 && paidSearchProviders.length > 0 ? 'the search and for contacts revealed' : 'contacts revealed';
      if (stopReason === 'user' || (stopRunRef.current && added < want)) {
        setBannerMsg(`Search stopped. ${plural(collected.length)} found so far are kept, and you were only charged for ${chargedFor}.`);
      } else if (stopReason === 'credits') {
        setBannerMsg(`You ran out of credits after ${plural(collected.length)}. Top up to carry on; nothing is charged twice.`);
      } else if (isMore) {
        setBannerMsg(
          added === 0
            ? 'No new leads in this batch. Try widening your filters.'
            : `Added ${plural(added)}` +
                (duplicates > 0 ? ` (${duplicates} already in your list were skipped)` : '') +
                (skipped.length > 0 ? `. ${skipped.map(providerName).join(', ')} can't load more, so the other providers were used.` : '.')
        );
      } else if (mode === 'live' && !resumeJobId && added < want && !runs.every((r) => r.status === 'error')) {
        setBannerMsg(`Found ${plural(added)} of the ${want.toLocaleString()} asked for. You're charged only for ${chargedFor}.`);
      }
      if (resumableJob) {
        setResumableSearch({ jobId: resumableJob, found: collected.length, leftToReveal: 0, fromEarlier: false });
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setBannerMsg('Search stopped. No more providers were asked.');
      } else {
        setErrorMsg(
          (err?.message || 'Lead discovery failed') +
            (added > 0 ? ` The ${added.toLocaleString()} found before this are kept.` : '')
        );
      }
    } finally {
      setStopping(false);
      setRunProgress(null);
      if (isMore) setLoadingMore(false);
      else setSearching(false);
      noteCharge(spent, balanceBefore);
      void refreshCredits();
    }
  }

  async function enrichLeadsBatch(
    selected: NormalizedLead[],
    preference: 'email_only' | 'phone_only' | 'email_and_phone',
    requestedDomainLimit?: number
  ) {
    // The server reveals up to 50 per request.
    const leadsToEnrich = selected.slice(0, 50);
    if (leadsToEnrich.length === 0) return;
    setEnriching(true);
    setErrorMsg(null);
    const slowEmails = preference !== 'phone_only' && leadsToEnrich.some((l) => l.source_provider === 'forager');
    setBannerMsg(slowEmails ? 'Looking up emails. Forager can take up to two minutes, so keep this page open.' : null);
    const balanceBefore = balance;
    setLastCharge(null);

    try {
      const hasCompanyRow = leadsToEnrich.some((l) => l.record_kind === 'company');
      const res = await fetch('/api/lead-gen/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preference,
          requestRef: crypto.randomUUID(),
          domainContactLimit: requestedDomainLimit ?? domainContactLimit,
          icpFilterContext: {
            titles: canonicalFilters.titles,
            departments: canonicalFilters.departments,
            seniorities: canonicalFilters.seniorities,
          },
          leads: leadsToEnrich,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }

      noteCharge(Number(json.creditsCharged || 0), balanceBefore);
      const returnedLeads = assignStableIds(Array.isArray(json.leads) ? json.leads : []);

      const groupedByBaseId = new Map<string, NormalizedLead[]>();
      for (const ret of returnedLeads) {
        const rid = ret.id!;
        const baseId = rid.includes('::') ? rid.split('::')[0] : rid;
        const arr = groupedByBaseId.get(baseId) || [];
        arr.push(ret);
        groupedByBaseId.set(baseId, arr);
      }

      setResult((prev) => {
        if (!prev) return prev;
        const nextLeads: NormalizedLead[] = [];
        for (const existing of prev.leads) {
          const eid = existing.id!;
          const replacement = groupedByBaseId.get(eid);
          if (replacement && replacement.length > 0) {
            nextLeads.push(...replacement);
            groupedByBaseId.delete(eid);
          } else {
            nextLeads.push(existing);
          }
        }
        for (const leftover of groupedByBaseId.values()) {
          nextLeads.push(...leftover);
        }
        return {
          ...prev,
          leads: nextLeads,
          leads_found: nextLeads.length,
        };
      });

      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const ret of returnedLeads) {
          const rid = ret.id!;
          const baseId = rid.includes('::') ? rid.split('::')[0] : rid;
          if (next.has(baseId) || leadsToEnrich.length === 1) {
            next.add(rid);
          }
        }
        return next;
      });

      if (hasCompanyRow && returnedLeads.length > 0) {
        const domainsCount = leadsToEnrich.filter((l) => l.record_kind === 'company').length;
        const pulledCount = returnedLeads.filter((l) => l.record_kind !== 'company').length;
        setExpansionStats((prev) => ({
          companiesFound: prev?.companiesFound ?? result?.leads_found ?? 0,
          contactsPulled: (prev?.contactsPulled || 0) + pulledCount,
          domainsExpanded: (prev?.domainsExpanded || 0) + domainsCount,
          creditsUsed: (prev?.creditsUsed || 0) + Number(json.creditsCharged || 0),
        }));
      }

      const notesList: string[] = Array.isArray(json.notes) ? json.notes : [];
      const skippedCount = Number(json.skippedAlreadyEnriched || 0);
      const skipNote =
        (skippedCount > 0 ? ` (${skippedCount} already enriched skipped)` : '') +
        (selected.length > leadsToEnrich.length ? `. ${selected.length - leadsToEnrich.length} more selected: press Enrich again` : '');
      const creditNote =
        Number(json.creditsCharged || 0) > 0 ? ` · ${json.creditsCharged} credits used` : '';
      const errNote =
        Array.isArray(json.errors) && json.errors.length > 0 ? `. ${json.errors[0].error}` : '';

      if (notesList.length > 0 && hasCompanyRow) {
        setBannerMsg(`${notesList.join(' · ')}${creditNote}${errNote}`);
      } else {
        setBannerMsg(
          `Revealed ${json.enrichedCount ?? 0} contact(s)${creditNote}${skipNote}${
            notesList.length > 0 ? ` · ${notesList.join(' · ')}` : ''
          }${errNote}`
        );
      }
    } catch (err: any) {
      setBannerMsg(null);
      setErrorMsg(err?.message || 'Enrichment failed');
    } finally {
      void refreshCredits();
      setEnriching(false);
    }
  }

  async function handleCheckPhoneStatus(lead: NormalizedLead) {
    if (!lead.phone_poll_request_id) return;
    setPollingPhone(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/lead-gen/poll-phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: lead.phone_poll_request_id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }

      if (Number(json.creditsCharged || 0) > 0) {
        noteCharge(Number(json.creditsCharged), balance);
        void refreshCredits();
      }
      if (json.status === 'completed') {
        setResult((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            leads: prev.leads.map((row) =>
              row.id === lead.id
                ? {
                    ...row,
                    phone: json.phone || row.phone,
                    phone_numbers: json.phone_numbers?.length ? json.phone_numbers : row.phone_numbers,
                    all_phones: json.phone_numbers?.length ? json.phone_numbers : row.all_phones,
                    company_phone: json.company_phone || row.company_phone,
                    phone_status: json.phone ? 'revealed' : 'not_found',
                    phone_poll_request_id: null,
                    enriched: Boolean(row.enriched || json.phone),
                    enriched_by: json.phone ? 'apollo' : row.enriched_by,
                    enriched_at: json.phone ? new Date().toISOString() : row.enriched_at,
                    access_tier: json.phone ? 'enriched' : row.access_tier,
                  }
                : row
            ),
          };
        });
        setBannerMsg(
          json.phone
            ? `Unlocked phone number for ${lead.full_name}: ${json.phone}`
            : `Apollo finished phone lookup for ${lead.full_name} (no direct phone found)`
        );
      } else {
        setBannerMsg(`Apollo phone enrichment still processing for ${lead.full_name} — check again in a few seconds.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to poll Apollo phone status');
    } finally {
      setPollingPhone(false);
    }
  }

  async function handleSaveSelected() {
    if (!result?.leads?.length) return;
    const chosen =
      selectedIds.size > 0
        ? result.leads.filter((l) => selectedIds.has(l.id!))
        : result.leads;

    setSaving(true);
    setErrorMsg(null);
    setBannerMsg(null);

    try {
      const res = await fetch('/api/lead-gen/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: result.job_id,
          campaignId: selectedCampaignId || null,
          listTag: listTag.trim() || null,
          fieldMap: selectedCampaignId && Object.keys(fieldMap).length > 0 ? fieldMap : undefined,
          leads: chosen,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }

      const limitNote =
        json.skippedLimitCount > 0
          ? ` ${json.skippedLimitCount} more weren't saved because your plan's limit of ${Number(json.leadLimit || 0).toLocaleString()} leads is reached. Remove leads you don't need or upgrade to save more.`
          : '';
      if (!selectedCampaignId) {
        setBannerMsg(`Saved ${json.savedCount} new lead(s) to your leads.${limitNote}`);
      } else {
        const notes: string[] = [];
        if (json.skippedPreviewCount > 0) notes.push(`${json.skippedPreviewCount} without a revealed email stayed in your leads only`);
        if (json.blockedCount > 0) notes.push(`${json.blockedCount} on your blocklist or unsubscribed were left out`);
        if (json.skippedOtherCampaignCount > 0) notes.push(`${json.skippedOtherCampaignCount} already in another active campaign were left out`);
        setBannerMsg(
          `Saved ${json.savedCount} new lead(s) and added ${json.enrolledCount} to the campaign.` +
            (notes.length ? ` ${notes.join('; ')}.` : '') +
            limitNote
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save leads');
    } finally {
      setSaving(false);
    }
  }

  const enrichedLeadsList = useMemo(
    () => (result?.leads || []).filter((l) => isLeadEnriched(l)),
    [result?.leads]
  );

  const visibleLeads = useMemo(() => {
    const base = result?.leads || [];
    const q = tableSearch.trim().toLowerCase();

    const filtered = base.filter((l) => {
      if (quickFilter === 'enriched' && !isLeadEnriched(l)) return false;
      if (quickFilter === 'email_ready' && !(l.email || l.has_email_available)) return false;
      if (quickFilter === 'phone_ready' && !(l.phone || l.has_phone_available)) return false;

      if (!q) return true;
      const haystack = [l.full_name, l.title, l.company, l.domain, l.email, l.location, l.industry]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    if (sortBy === 'relevance') return filtered;

    return [...filtered].sort((a, b) => {
      if (sortBy === 'enriched_first') {
        return Number(isLeadEnriched(b)) - Number(isLeadEnriched(a));
      }
      if (sortBy === 'company_size') {
        return parseSizeLowerBound(b) - parseSizeLowerBound(a);
      }
      return (a.full_name || '').localeCompare(b.full_name || '');
    });
  }, [result?.leads, tableSearch, quickFilter, sortBy]);

  const getExportLeads = (enrichedOnly = false) => {
    if (!result?.leads?.length) return [];
    const base = enrichedOnly ? enrichedLeadsList : result.leads;
    if (enrichedOnly) return base;
    return selectedIds.size > 0 ? base.filter((l) => selectedIds.has(l.id!)) : base;
  };

  const handleExportCsv = (enrichedOnly = false) => {
    const rows = getExportLeads(enrichedOnly);
    if (rows.length === 0) return;
    const csv = formatDiscoveredLeadsCsv(rows, listTag);
    const stamp = new Date().toISOString().slice(0, 10);
    const suffix = enrichedOnly ? '-enriched' : '';
    triggerFileDownload(`scalepods-leads${suffix}-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleExportJson = (singleLead?: NormalizedLead) => {
    const rows = singleLead ? [singleLead] : getExportLeads(false);
    if (rows.length === 0) return;
    const jsonStr = formatDiscoveredLeadsJson(rows, listTag);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerFileDownload(`scalepods-leads-${stamp}.json`, jsonStr, 'application/json;charset=utf-8');
  };

  const toggleAllVisible = () => {
    if (visibleLeads.length === 0) return;
    const allVisibleSelected = visibleLeads.every((l) => selectedIds.has(l.id!));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const l of visibleLeads) {
        if (allVisibleSelected) next.delete(l.id!);
        else next.add(l.id!);
      }
      return next;
    });
  };

  const campaignOptions = useMemo(
    () => [
      { value: '', label: 'Save to CRM only' },
      ...campaigns.map((c) => ({ value: c.id, label: `${c.name} (${c.status})` })),
    ],
    [campaigns]
  );

  return (
    <div className="w-full max-w-[1440px] mx-auto pt-2 pb-16 space-y-5 min-w-0 text-fg">
      {/* Top Header */}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-tint/[0.08] pb-4 min-w-0">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 text-[11px] text-brand">
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>ICP LEAD DISCOVERY WATERFALL</span>
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-fg">
            Multi-Provider Lead Discovery
          </h1>
          <p className="text-xs text-fg-3 truncate">
            Find B2B prospects, reveal their emails and phones, and save them to your leads.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-tint/[0.08] px-3 py-1.5 text-xs text-fg-2">
            <span>Credits per contact</span>
            <InfoHoverCard
              title="Credits per revealed contact"
              description="Emails and phones are charged only when revealed, and never twice for a contact you already have. Some providers also charge for the search itself, even in Preview."
              side="bottom"
              align="end"
              example={pricingRows}
            />
          </div>

          <Link
            href="/dashboard/email?tab=settings&section=activity"
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-tint/[0.08] hover:border-tint/[0.16] px-3 py-1.5 text-xs text-fg transition-colors shrink-0"
          >
            <History className="w-3.5 h-3.5 text-fg-3" />
            <span>Audit Logs</span>
          </Link>
        </div>
      </header>

      {/* Plain-English filter bar */}
      <section className="bg-surface border border-tint/[0.08] rounded-xl p-3.5 space-y-2 min-w-0">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 min-w-0">
          <div className="relative flex-1 min-w-0">
            <Wand2 className="w-3.5 h-3.5 text-brand absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={nlPrompt}
              onChange={(e) => setNlPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleGenerateFromNl();
              }}
              placeholder="Describe your ICP in plain English (e.g., Founders & CEOs at private real estate companies in US, 51-200 employees, verified email)..."
              className="w-full min-w-0 rounded-lg bg-surface-2 border border-tint/[0.08] pl-9 pr-3 py-2 text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand/60"
            />
          </div>
          <button
            type="button"
            onClick={handleGenerateFromNl}
            disabled={parsingNl || nlPrompt.trim().length < 3}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-surface-2 border border-brand/40 hover:border-brand disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-brand transition-colors shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${parsingNl ? 'animate-spin' : ''}`} />
            <span>{parsingNl ? 'Filling in...' : 'Fill filters from description'}</span>
          </button>
        </div>
        {nlStatusMsg && <div className="text-[11px] text-success">{nlStatusMsg}</div>}
        {unsupported.length > 0 && (
          <div className="text-[11px] text-warning" role="status">
            There's no filter for {unsupported.map((u) => `"${u}"`).join(', ')}, so the search won't use{' '}
            {unsupported.length === 1 ? 'it' : 'them'}.
          </div>
        )}
      </section>

      {/* Split: Left ICP Filter Sidebar + Right Results & Preview Panel */}
      <div className="flex flex-col lg:flex-row gap-5 items-start min-w-0">
        {/* Left Filter Sidebar */}
        <aside className="w-full lg:w-[320px] xl:w-[340px] shrink-0 bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3.5 min-w-0">
          <div className="flex items-center justify-between gap-2 border-b border-tint/[0.08] pb-2.5">
            <span className="text-xs font-semibold text-fg">ICP Filters</span>
            <DarkSelect
              ariaLabel="Waterfall mode"
              value={mode}
              onChange={(val) => setMode(val as 'live' | 'mock')}
              className="w-28"
              options={[
                { value: 'live', label: 'Live APIs' },
                { value: 'mock', label: 'Mock Mode' },
              ]}
            />
          </div>

          {mode === 'live' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-medium text-fg-3">Providers, asked in order</span>
                <InfoHoverCard
                  title="How providers are used"
                  description="We ask the first one you turned on, then the next only for the leads still needed. People found twice are counted once."
                  side="bottom"
                  align="start"
                  example={ALL_LIVE_PROVIDERS.map((p) => ({ label: p.label, value: p.hint }))}
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {ALL_LIVE_PROVIDERS.map((p) => {
                  const ready = configured?.[p.id] !== false;
                  const active = ready && Boolean(enabledProviders[p.id]);
                  const fee = searchFeeCredits(p.id, searchRates);
                  const status = !ready
                    ? 'Not set up yet'
                    : PROVIDER_PRICING[p.id]?.freePreviewSupported
                      ? 'Free preview'
                      : fee && isSearchFeeProvider(p.id)
                        ? `${fee} cr per ${SEARCH_FEE_PEOPLE[p.id]}`
                        : 'No free preview';
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={!ready}
                      onClick={() => setEnabledProviders((prev) => ({ ...prev, [p.id]: !prev[p.id] }))}
                      title={ready ? p.hint : `${p.label} isn't set up yet.${missing.settings[p.id] ? ` This is ${missing.server}, and it is missing ${missing.settings[p.id].join(' and ')}.` : ''}`}
                      aria-pressed={active}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors min-w-0 disabled:cursor-not-allowed disabled:opacity-50 ${
                        active
                          ? 'bg-brand/10 border-brand/50 text-fg'
                          : 'bg-canvas border-tint/[0.08] text-fg-3 hover:text-fg-2'
                      }`}
                    >
                      <ProviderLogo provider={p.id} className="w-4 h-4 shrink-0" />
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block text-xs font-medium truncate">{p.label}</span>
                        <span className="block text-[10px] text-fg-4 truncate">{status}</span>
                      </span>
                      {active && <Check className="w-3.5 h-3.5 shrink-0 text-brand" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              {missing.admin && (missing.settings.prospeo || missing.settings.forager) && (
                <p className="text-[10.5px] leading-relaxed text-amber-500">
                  Only admins see this. You are on {missing.server}. It is missing {[...(missing.settings.prospeo ?? []), ...(missing.settings.forager ?? [])].join(', ')}.
                  {missing.misnamed.length > 0 && ` It does have ${missing.misnamed.join(', ')}, which isn't a name the app reads.`} In Vercel, add each for Production and redeploy. On a computer, put them in .env.local and restart.
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 min-w-0">
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-medium text-fg-3">Job Titles</label>
              <input
                type="text"
                value={titlesRaw}
                onChange={(e) => setTitlesRaw(e.target.value)}
                placeholder="founder, ceo"
                className="w-full rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand/60"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-medium text-fg-3">Exclude Titles</label>
              <input
                type="text"
                value={excludeTitlesRaw}
                onChange={(e) => setExcludeTitlesRaw(e.target.value)}
                placeholder="intern, assistant"
                className="w-full rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand/60"
              />
            </div>
          </div>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-fg-3">Seniorities</span>
            <div className="flex flex-wrap gap-1">
              {SENIORITY_OPTIONS.map((s) => {
                const selected = seniorities.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() =>
                      setSeniorities((prev) =>
                        prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id]
                      )
                    }
                    className={`px-2 py-0.5 rounded text-[11px] border transition-colors ${
                      selected
                        ? 'bg-brand/15 border-brand/50 text-brand font-medium'
                        : 'bg-surface-2 border-tint/[0.08] text-fg-3 hover:text-fg'
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 min-w-0">
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-medium text-fg-3">Locations</label>
              <input
                type="text"
                value={locationsRaw}
                onChange={(e) => setLocationsRaw(e.target.value)}
                placeholder="Toronto, US"
                className="w-full rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand/60"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-medium text-fg-3">Keywords</label>
              <input
                type="text"
                value={keywordsRaw}
                onChange={(e) => setKeywordsRaw(e.target.value)}
                placeholder="real estate, SaaS"
                className="w-full rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand/60"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 min-w-0">
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-medium text-fg-3">Industries</label>
              <input
                type="text"
                value={industriesRaw}
                onChange={(e) => setIndustriesRaw(e.target.value)}
                placeholder="IT, Real Estate"
                className="w-full rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none focus:border-brand/60"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-medium text-fg-3">Company Size</label>
              <DarkSelect
                ariaLabel="Company size"
                value={companySize}
                onChange={setCompanySize}
                options={[
                  { value: '', label: 'Any size' },
                  { value: '1-10', label: '1-10' },
                  { value: '11-50', label: '11-50' },
                  { value: '51-200', label: '51-200' },
                  { value: '201-500', label: '201-500' },
                  { value: '501-1000', label: '501-1000' },
                  { value: '1001-5000', label: '1001-5000' },
                  { value: '5001+', label: '5001+' },
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 min-w-0">
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-medium text-fg-3">Company Type</label>
              <DarkSelect
                ariaLabel="Company type"
                value={companyType}
                onChange={(v) => setCompanyType(v as CanonicalCompanyType | '')}
                options={[
                  { value: '', label: 'Any type' },
                  { value: 'private', label: 'Private' },
                  { value: 'public', label: 'Public' },
                  { value: 'non_profit', label: 'Non-profit' },
                  { value: 'educational', label: 'Educational' },
                  { value: 'government', label: 'Government' },
                  { value: 'self_employed', label: 'Self-employed' },
                ]}
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-medium text-fg-3">Email Status</label>
              <DarkSelect
                ariaLabel="Email status"
                value={emailStatus}
                onChange={(v) => setEmailStatus(v as EmailStatusFilter | '')}
                options={[
                  { value: '', label: 'Any status' },
                  { value: 'verified', label: 'Verified' },
                  { value: 'likely_to_engage', label: 'Likely to engage' },
                  { value: 'unverified', label: 'Unverified' },
                ]}
              />
            </div>
          </div>

          {/* Collapsible More Filters */}
          <div className="border-t border-tint/[0.08] pt-2.5">
            <button
              type="button"
              onClick={() => setShowMoreFilters((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-medium text-fg-2 hover:text-fg"
            >
              <span>More Filters (Tech, Funding, Domains)</span>
              {showMoreFilters ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>

            {showMoreFilters && (
              <div className="mt-3 space-y-2.5">
                <div className="grid grid-cols-2 gap-2 min-w-0">
                  <input
                    type="text"
                    value={departmentsRaw}
                    onChange={(e) => setDepartmentsRaw(e.target.value)}
                    placeholder="Departments (sales)"
                    className="rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={excludeKeywordsRaw}
                    onChange={(e) => setExcludeKeywordsRaw(e.target.value)}
                    placeholder="Exclude keywords"
                    className="rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 min-w-0">
                  <input
                    type="text"
                    value={companyNamesRaw}
                    onChange={(e) => setCompanyNamesRaw(e.target.value)}
                    placeholder="Company names"
                    className="rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={companyDomainsRaw}
                    onChange={(e) => setCompanyDomainsRaw(e.target.value)}
                    placeholder="Domains (acme.io)"
                    className="rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 min-w-0">
                  <input
                    type="text"
                    value={companyLocationsRaw}
                    onChange={(e) => setCompanyLocationsRaw(e.target.value)}
                    placeholder="HQ Locations"
                    className="rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={technologiesRaw}
                    onChange={(e) => setTechnologiesRaw(e.target.value)}
                    placeholder="Tech (HubSpot, React)"
                    className="rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 min-w-0">
                  <input
                    type="text"
                    value={fundingStage}
                    onChange={(e) => setFundingStage(e.target.value)}
                    placeholder="Funding (Seed, Series A)"
                    className="rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={revenueRange}
                    onChange={(e) => setRevenueRange(e.target.value)}
                    placeholder="Revenue ($1M-$10M)"
                    className="rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-4 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 min-w-0">
                  <input
                    type="number"
                    value={yearFoundedMin}
                    onChange={(e) => setYearFoundedMin(e.target.value)}
                    placeholder="Founded min (2015)"
                    className="rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs font-mono text-fg placeholder:text-fg-4 focus:outline-none"
                  />
                  <input
                    type="number"
                    value={yearFoundedMax}
                    onChange={(e) => setYearFoundedMax(e.target.value)}
                    placeholder="Founded max (2025)"
                    className="rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs font-mono text-fg placeholder:text-fg-4 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5 border-t border-tint/[0.08] pt-3 min-w-0">
            <div className="space-y-1 min-w-0">
              <label htmlFor="lead-limit" className="block text-[11px] font-medium text-fg-3">Limit</label>
              <input
                id="lead-limit"
                type="number"
                min={1}
                value={targetCount || ''}
                onChange={(e) => setTargetCount(Math.min(1_000_000, Math.max(0, Math.floor(Number(e.target.value) || 0))))}
                onBlur={() => setTargetCount((n) => Math.max(1, n || 5))}
                className="w-full rounded-lg bg-surface-2 border border-tint/[0.08] px-2.5 py-1.5 text-xs font-mono text-fg tabular-nums focus:outline-none focus:border-brand/60"
              />
            </div>
            <div className="col-span-2 space-y-1 min-w-0">
              <label className="block text-[11px] font-medium text-fg-3">What to get</label>
              <DarkSelect
                ariaLabel="Reveal mode"
                value={revealMode}
                onChange={(v) => setRevealMode(v as RevealMode)}
                options={REVEAL_MODES.map((m) => ({
                  value: m.id,
                  label: m.id === 'preview' ? m.label : `${m.label} (${perLeadLabel(m.id)})`,
                }))}
              />
            </div>
          </div>

          <div className="rounded-lg bg-canvas border border-tint/[0.08] px-2.5 py-2 text-[11px] text-fg-3 space-y-1" aria-live="polite">
            <p className="flex flex-wrap items-center gap-x-1.5">
              <CreditCoin size={13} />
              <span className="font-medium text-fg tabular-nums">
                {mode === 'mock'
                  ? 'Sandbox mode uses no credits.'
                  : noProvider
                    ? 'Turn on a provider to search.'
                    : !cost || cost.max === 0
                      ? 'This search is free'
                      : `This search: up to ${cost.max.toLocaleString()} credits`}
              </span>
            </p>
            {cost && cost.max > 0 && (
              <ul className="tabular-nums">
                {cost.search > 0 && (
                  <li>
                    Search: up to {cost.search.toLocaleString()} (
                    {paidSearchProviders
                      .map((id) => `${providerName(id)} ${searchFeeCredits(id, searchRates)} per ${SEARCH_FEE_PEOPLE[id]} people`)
                      .join(', ')}
                    )
                  </li>
                )}
                {cost.reveals > 0 && <li>Contacts: up to {cost.reveals.toLocaleString()}, only for those found</li>}
              </ul>
            )}
            {balance !== null && mode === 'live' && cost && (
              <p className="tabular-nums">
                Balance {balance.toLocaleString()}
                {cost.max > 0 && !shortfall ? `, at least ${(Math.round((balance - cost.max) * 100) / 100).toLocaleString()} after` : ''}
              </p>
            )}
            {lastCharge && mode === 'live' && <CreditChange {...lastCharge} />}
            {shortfall && (
              <p className="text-warning">
                Not enough credits for {costCount.toLocaleString()} leads.{' '}
                {affordable > 0 ? (
                  <button type="button" onClick={() => setTargetCount(affordable)} className="font-medium underline">
                    Use {affordable.toLocaleString()}
                  </button>
                ) : (
                  'Top up or upgrade to search.'
                )}
              </p>
            )}
            {revealMode === 'preview' && mode === 'live' && paidSearchProviders.length > 0 && (
              <p>
                {paidSearchProviders.map(providerName).join(' and ')} {paidSearchProviders.length === 1 ? 'has' : 'have'} no free
                preview: the search finds people without contact details. Choose emails or phones to reveal them in the same run.
              </p>
            )}
            {targetCount > MAX_RUN_LEADS && (
              <p className="text-warning">
                One search brings up to {MAX_RUN_LEADS.toLocaleString()} leads. Use Find more for the next ones.
              </p>
            )}
            {runTarget > RUN_BATCH_SIZE && mode === 'live' && (
              <p>Runs in batches of {RUN_BATCH_SIZE}. Keep this page open; you can stop at any time.</p>
            )}
            {skippedReasons.map((reason) => (
              <p key={reason}>{reason}</p>
            ))}
          </div>

          {(coverageNotes.length > 0 || unreadableFilters.length > 0 || hunterUnmapped.length > 0) && (
            <div className="rounded-lg bg-warning/10 px-2.5 py-2 text-[11px] text-warning space-y-0.5" aria-live="polite">
              {unreadableFilters.map((text) => (
                <p key={text} className="font-medium">
                  Couldn't read {text}.
                </p>
              ))}
              {unusedFilters.length > 0 && (
                <p className="font-medium">
                  {selectedProviderOrder.length === 1
                    ? `${providerName(selectedProviderOrder[0])} can't filter by`
                    : 'None of your providers can filter by'}{' '}
                  {unusedFilters.join(', ')}, so {unusedFilters.length === 1 ? 'it' : 'they'} won't narrow the results.
                </p>
              )}
              {coverageNotes
                .filter((n) => n.ignored.some((f) => !unusedFilters.includes(f)))
                .map((n) => (
                  <p key={n.provider}>
                    {n.providerName} doesn't use: {n.ignored.filter((f) => !unusedFilters.includes(f)).join(', ')}.
                  </p>
                ))}
              {hunterUnmapped.length > 0 && (
                <p>Hunter filters by country, so it won't narrow to: {hunterUnmapped.join(', ')}.</p>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => handleSearch(1)}
            disabled={searching || loadingMore || noProvider || Boolean(shortfall)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 px-4 py-2.5 text-xs font-medium text-white transition-colors"
          >
            {searching ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span className="tabular-nums">
              {searching
                ? runProgress && runProgress.target > RUN_BATCH_SIZE
                  ? `Found ${runProgress.found.toLocaleString()} of ${runProgress.target.toLocaleString()}...`
                  : 'Searching...'
                : 'Search leads'}
            </span>
          </button>
          {(searching || loadingMore) && (
            <button
              type="button"
              onClick={handleStopSearch}
              disabled={stopping}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-surface-2 border border-tint/[0.08] hover:bg-tint/[0.1] disabled:opacity-60 px-4 py-2 text-xs font-medium text-fg transition-colors"
            >
              {stopping ? 'Stopping, keeping leads found so far...' : 'Stop search'}
            </button>
          )}
        </aside>

        {/* Right Results & Direct Preview Panel */}
        <main className="flex-1 min-w-0 w-full space-y-4">
          {/* Provider site links: compact row, details on demand */}
          <ProviderLinksBar
            links={previewLinks}
            copiedKey={copiedKey}
            toast={previewToast}
            onCopy={copyValue}
          />

          <PastSearches onDownload={(name, csv) => triggerFileDownload(name, csv, 'text/csv;charset=utf-8')} />

          {resumableSearch && !searching && (
            <div className="rounded-xl bg-warning/10 border border-warning/30 px-4 py-3 text-xs text-fg flex flex-wrap items-center gap-2">
              <span className="flex-1 min-w-[200px]">
                {resumableSearch.fromEarlier
                  ? `Your last paid search stopped with ${resumableSearch.found} lead${resumableSearch.found === 1 ? '' : 's'} found. They're already paid for.`
                  : 'You can carry on this search from where it stopped. Leads already paid for are not charged again.'}
              </span>
              {resumableSearch.fromEarlier && resumableSearch.leads && (
                <button
                  type="button"
                  onClick={showEarlierSearch}
                  className="rounded-lg bg-surface-2 border border-tint/[0.08] hover:bg-tint/[0.1] px-3 py-1.5 font-medium"
                >
                  Show them
                </button>
              )}
              <button
                type="button"
                onClick={() => handleSearch(1, resumableSearch.jobId)}
                className="rounded-lg bg-brand-solid hover:bg-brand-solid-hover px-3 py-1.5 font-medium text-white"
              >
                Resume search
              </button>
              <button
                type="button"
                onClick={dismissEarlierSearch}
                className="rounded-lg px-3 py-1.5 font-medium text-fg-3 hover:text-fg"
              >
                Dismiss
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-danger/10 px-4 py-3 text-xs text-danger">
              {errorMsg}
            </div>
          )}

          {bannerMsg && (
            <div className="rounded-xl bg-success/10 px-4 py-3 text-xs text-success flex items-center justify-between gap-2">
              <span>{bannerMsg}</span>
              <Link href="/dashboard/email?tab=settings&section=activity" className="underline shrink-0">
                Audit Logs →
              </Link>
            </div>
          )}

          {/* Waterfall Breakdown Bar */}
          {result && (
            <section className="bg-surface border border-tint/[0.08] rounded-xl p-3.5 space-y-2 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {result.provider_runs.map((run) => (
                    <div
                      key={`${run.provider_id}-${run.status}`}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border tabular-nums ${
                        run.status === 'rate_limited' || run.status === 'circuit_open'
                          ? 'bg-warning/10 text-warning border-warning/30'
                          : run.status === 'error'
                          ? 'bg-danger/10 text-danger border-danger/30'
                          : run.status === 'skipped'
                          ? 'bg-surface text-fg-3 border-tint/[0.08]'
                          : 'bg-surface-2 text-fg border-tint/[0.08]'
                      }`}
                    >
                      <ProviderLogo provider={run.provider_id} className="w-3.5 h-3.5 shrink-0" />
                      <span className="font-semibold">{providerName(run.provider_id)}:</span>
                      <span className="text-fg">{run.accepted_count}</span>
                      {typeof run.total_available === 'number' && (
                        <span
                          className="text-fg-3"
                          title={`${providerName(run.provider_id)} reports about ${run.total_available.toLocaleString()} people match these filters`}
                        >
                          of ~{run.total_available.toLocaleString()}
                        </span>
                      )}
                      {RUN_STATUS_LABEL[run.status] && <span className="text-fg-3">· {RUN_STATUS_LABEL[run.status]}</span>}
                    </div>
                  ))}
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-2 border border-tint/[0.08] text-fg-2 tabular-nums">
                    Deduped: <span className="text-fg font-semibold">{result.duplicates_skipped}</span>
                  </span>
                </div>

                {expansionStats ? (
                  <div className="px-2.5 py-1 rounded-lg bg-success/10 text-[11px] text-success tabular-nums">
                    {expansionStats.companiesFound} companies found · {expansionStats.contactsPulled} contacts pulled from {expansionStats.domainsExpanded} domain{expansionStats.domainsExpanded === 1 ? '' : 's'} · <CreditCoin size={12} /> {expansionStats.creditsUsed} credits used
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="text-xs text-success tabular-nums">
                      {result.leads.length} lead{result.leads.length === 1 ? '' : 's'}
                      {searchPage > 1 ? ` · batch ${searchPage}` : ` · ${result.status}`}
                    </div>
                    {canPage && (
                      <button
                        type="button"
                        onClick={() => handleSearch(searchPage + 1)}
                        disabled={
                          loadingMore ||
                          searching ||
                          noMoreResults ||
                          searchPage >= MAX_SEARCH_PAGE ||
                          lastSearchSig !== currentSearchSig
                        }
                        title={
                          lastSearchSig !== currentSearchSig
                            ? 'Your filters changed. Run the search again first.'
                            : noMoreResults
                              ? 'The last batch had no new leads.'
                              : `Get the next ${canonicalFilters.limit} with the same filters. Leads you already have are skipped.`
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-tint/[0.08] bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-fg hover:border-brand/50 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {loadingMore ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                        <span>{loadingMore ? 'Finding more...' : 'Find more'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              {result.provider_runs.some((r) => r.error_message || r.adaptation_note) && (
                <div className="text-[11px] text-fg-3 space-y-0.5">
                  {result.provider_runs
                    .filter((r) => r.error_message)
                    .map((r) => (
                      <div key={`err-${r.provider_id}`}>{r.error_message}</div>
                    ))}
                  {result.provider_runs
                    .filter((r) => r.adaptation_note)
                    .map((r) => (
                      <div key={`adapt-${r.provider_id}`} className="text-brand/80">
                        {providerName(r.provider_id)}: {r.adaptation_note}
                      </div>
                    ))}
                </div>
              )}
            </section>
          )}

          {/* Leads Table & Actions */}
          <section className="bg-surface border border-tint/[0.08] rounded-xl p-4 space-y-3.5 min-w-0">
            <div className="flex flex-col gap-3 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-fg min-w-0">
                  <Users className="w-4 h-4 text-brand shrink-0" />
                  <span className="truncate tabular-nums">
                    Discovered Profiles ({visibleLeads.length}
                    {result && visibleLeads.length !== result.leads.length ? ` of ${result.leads.length}` : ''})
                  </span>
                  {enrichedLeadsList.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-success/15 text-[11px] text-success tabular-nums">
                      {enrichedLeadsList.length} Enriched
                    </span>
                  )}
                </div>

                {result && result.leads.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExportCsv(false)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] hover:border-tint/[0.16] px-2.5 py-1.5 text-xs text-fg transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-fg-3" />
                      <span>Export CSV</span>
                    </button>
                    <button
                      type="button"
                      disabled={enrichedLeadsList.length === 0}
                      onClick={() => handleExportCsv(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-surface-2 border border-success/30 hover:border-success/50 disabled:opacity-40 disabled:border-tint/[0.06] px-2.5 py-1.5 text-xs text-success transition-colors tabular-nums"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Export Enriched ({enrichedLeadsList.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportJson()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-surface-2 border border-tint/[0.08] hover:border-tint/[0.16] px-2.5 py-1.5 text-xs text-fg transition-colors"
                    >
                      <FileJson className="w-3.5 h-3.5 text-fg-3" />
                      <span>Export JSON</span>
                    </button>
                  </div>
                )}
              </div>

              {result && result.leads.length > 0 && (
                <>
                  {/* Batch Enrich & Save Toolbar */}
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-tint/[0.06] min-w-0">
                    <DarkSelect
                      ariaLabel="What to reveal"
                      value={enrichActionType}
                      onChange={(v) => setEnrichActionType(v as any)}
                      className="w-48"
                      options={[
                        { value: 'email_only', label: 'Emails' },
                        { value: 'phone_only', label: 'Phones' },
                        { value: 'email_and_phone', label: 'Emails and phones' },
                      ]}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        enrichLeadsBatch(
                          result.leads.filter((l) => selectedIds.has(l.id!)),
                          enrichActionType
                        )
                      }
                      disabled={enriching || selectedIds.size === 0}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-surface-2 border border-brand/40 hover:border-brand disabled:opacity-50 px-3 py-1.5 text-xs font-medium text-brand transition-colors shrink-0"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span className="tabular-nums">
                        {enriching
                          ? 'Enriching...'
                          : `Enrich (${selectedIds.size})${enrichCost > 0 ? ` · up to ${enrichCost.toLocaleString()} cr` : ''}`}
                      </span>
                    </button>

                    <div className="relative w-44 min-w-0">
                      <Tag className="w-3 h-3 text-fg-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={listTag}
                        onChange={(e) => setListTag(e.target.value)}
                        placeholder="List tag (optional)"
                        className="w-full rounded-lg bg-surface-2 border border-tint/[0.08] pl-7 pr-2.5 py-1.5 text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand/60"
                      />
                    </div>

                    <DarkSelect
                      ariaLabel="Target campaign"
                      value={selectedCampaignId}
                      onChange={setSelectedCampaignId}
                      className="w-48"
                      options={campaignOptions}
                    />

                    <button
                      type="button"
                      onClick={handleSaveSelected}
                      disabled={saving || result.leads.length === 0}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 px-3.5 py-1.5 text-xs font-medium text-white transition-colors shrink-0"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{saving ? 'Saving...' : `Save (${selectedIds.size || result.leads.length})`}</span>
                    </button>
                  </div>

                  {selectedCampaignId && campaignVars.length > 0 && (
                    <div className="rounded-lg bg-canvas border border-tint/[0.08] px-2.5 py-2 space-y-1.5">
                      <p className="text-[11px] text-fg-3">
                        This campaign's emails use {campaignVars.length === 1 ? 'a field' : 'fields'} these leads don't have yet.
                        Choose what to fill {campaignVars.length === 1 ? 'it' : 'each'} with, or leave it empty to use the email's fallback text.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {campaignVars.map((v) => (
                          <label key={v} className="flex items-center gap-1.5 text-[11px] text-fg-2">
                            <code className="rounded bg-surface-2 px-1 py-0.5 text-[10.5px]">{`{{${v}}}`}</code>
                            <DarkSelect
                              ariaLabel={`Field for ${v}`}
                              value={fieldMap[v] || ''}
                              onChange={(val) =>
                                setFieldMap((prev) => {
                                  const next = { ...prev };
                                  if (val) next[v] = val;
                                  else delete next[v];
                                  return next;
                                })
                              }
                              className="w-40"
                              options={[
                                { value: '', label: 'Leave empty' },
                                ...DISCOVERED_LEAD_FIELDS.map((f) => ({ value: f.key, label: f.label })),
                              ]}
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Table Filter & Sort Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-tint/[0.06] min-w-0">
                    <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                      <div className="relative w-52 min-w-0">
                        <Search className="w-3.5 h-3.5 text-fg-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={tableSearch}
                          onChange={(e) => setTableSearch(e.target.value)}
                          placeholder="Filter results..."
                          className="w-full rounded-lg bg-canvas border border-tint/[0.08] pl-8 pr-2.5 py-1 text-xs text-fg placeholder:text-fg-3 focus:outline-none focus:border-brand/60"
                        />
                      </div>

                      <div className="inline-flex max-w-full items-center gap-1 overflow-x-auto whitespace-nowrap rounded-lg bg-canvas border border-tint/[0.08] p-0.5">
                        {(
                          [
                            { id: 'all', label: 'All' },
                            { id: 'enriched', label: 'Enriched' },
                            { id: 'email_ready', label: 'Email Ready' },
                            { id: 'phone_ready', label: 'Phone Ready' },
                          ] as const
                        ).map((pill) => (
                          <button
                            key={pill.id}
                            type="button"
                            onClick={() => setQuickFilter(pill.id)}
                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                              quickFilter === pill.id
                                ? 'bg-surface-2 text-fg border border-tint/[0.12]'
                                : 'text-fg-3 hover:text-fg'
                            }`}
                          >
                            {pill.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Filter className="w-3.5 h-3.5 text-fg-3" />
                      <DarkSelect
                        ariaLabel="Sort results"
                        value={sortBy}
                        onChange={(v) => setSortBy(v as SortOption)}
                        className="w-40"
                        options={[
                          { value: 'relevance', label: 'Sort: Relevance' },
                          { value: 'enriched_first', label: 'Sort: Enriched First' },
                          { value: 'company_size', label: 'Sort: Company Size' },
                          { value: 'name_asc', label: 'Sort: Name A-Z' },
                        ]}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>

            {!result ? (
              <div className="py-12 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">
                Use natural language or manual ICP filters on the left, then click <strong className="text-fg-2">Search leads</strong>.
              </div>
            ) : visibleLeads.length === 0 ? (
              <div className="py-10 text-center text-xs text-fg-3 border border-tint/[0.08] rounded-lg">
                No contacts match the active view. Clear filters or run another search.
              </div>
            ) : (
              <div className="w-full max-w-full overflow-x-auto border border-tint/[0.08] rounded-lg">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-surface-2 border-b border-tint/[0.08] text-[11px] text-fg-3">
                      <th className="py-2.5 px-3 w-8">
                        <SelectBox
                          checked={visibleLeads.length > 0 && visibleLeads.every((l) => selectedIds.has(l.id!))}
                          indeterminate={
                            visibleLeads.some((l) => selectedIds.has(l.id!)) &&
                            !visibleLeads.every((l) => selectedIds.has(l.id!))
                          }
                          onToggle={toggleAllVisible}
                          label="Select all visible leads"
                        />
                      </th>
                      <th className="py-2.5 px-3">Contact / Company</th>
                      <th className="py-2.5 px-3">Organization &amp; Size</th>
                      <th className="py-2.5 px-3">Location</th>
                      <th className="py-2.5 px-3">Contact &amp; Channels</th>
                      <th className="py-2.5 px-3">Provider</th>
                      <th className="py-2.5 px-3 text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-tint/[0.06]">
                    {visibleLeads.map((lead) => {
                      const rowId = lead.id!;
                      return (
                        <LeadResultRow
                          key={rowId}
                          lead={lead}
                          rowId={rowId}
                          checked={selectedIds.has(rowId)}
                          copiedKey={copiedKey}
                          onToggle={toggleOne}
                          onInspect={handleInspect}
                          onCopy={copyValue}
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </main>
      </div>

      {/* Live-Synced Scrollable 360° Lead Details + Raw API JSON Slide-Over Drawer */}
      {inspectedLead && (
        <div
          className="fixed inset-0 z-[55] bg-scrim flex items-center justify-end"
          onClick={() => setInspectedLeadId(null)}
        >
          <div
            className="w-full max-w-xl h-screen bg-surface border-l border-line flex flex-col overflow-hidden shadow-xl z-[60]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sticky Header */}
            {(() => {
              const tier = getLeadTierMeta(inspectedLead);
              const isCompanyRow = inspectedLead.record_kind === 'company';
              const websiteUrl =
                inspectedLead.website || (inspectedLead.domain ? `https://${inspectedLead.domain}` : null);
              return (
                <div className="shrink-0 p-5 pb-3.5 border-b border-tint/[0.08] space-y-2.5 bg-surface">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <ProviderBadge provider={inspectedLead.source_provider} />
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] ${getTierBadgeClasses(
                            tier.tone
                          )}`}
                        >
                          {tier.label}
                        </span>
                        {inspectedLead.decision_maker && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-warning/10 text-[11px] text-warning">
                            <Award className="w-3 h-3" />
                            <span>Decision Maker</span>
                          </span>
                        )}
                      </div>
                      <h2 className="text-base font-semibold text-fg truncate">{inspectedLead.full_name}</h2>
                      <p className="text-xs text-fg-3 truncate">
                        {isCompanyRow
                          ? `${inspectedLead.domain} · ${
                              inspectedLead.contacts_count ?? inspectedLead.company_email_counts?.personal ?? 0
                            } personal emails available`
                          : asCleanString(inspectedLead.headline) || asCleanString(inspectedLead.title) || 'Role unlisted'}
                        {!isCompanyRow && asCleanString(inspectedLead.company) ? ` · ${inspectedLead.company}` : ''}
                      </p>

                      {/* Clickable Social Bar & Single-Lead Export */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {inspectedLead.linkedin_url && (
                          <a
                            href={inspectedLead.linkedin_url}
                            target="_blank"
                            rel="noreferrer"
                            title="Person LinkedIn"
                            aria-label="Person LinkedIn"
                            className="p-1.5 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-brand/40 text-brand transition-colors"
                          >
                            <Linkedin className="w-3.5 h-3.5" />
                          </a>
                        )}
                        {websiteUrl && (
                          <a
                            href={websiteUrl}
                            target="_blank"
                            rel="noreferrer"
                            title="Company Website"
                            aria-label="Company Website"
                            className="p-1.5 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-brand/40 text-fg-2 hover:text-fg transition-colors"
                          >
                            <Globe className="w-3.5 h-3.5" />
                          </a>
                        )}
                        {inspectedLead.company_linkedin_url && (
                          <a
                            href={inspectedLead.company_linkedin_url}
                            target="_blank"
                            rel="noreferrer"
                            title="Company LinkedIn"
                            aria-label="Company LinkedIn"
                            className="p-1.5 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-brand/40 text-fg-2 hover:text-brand transition-colors"
                          >
                            <Building2 className="w-3.5 h-3.5" />
                          </a>
                        )}
                        {(inspectedLead.twitter_url || inspectedLead.company_twitter_url) && (
                          <a
                            href={inspectedLead.twitter_url || inspectedLead.company_twitter_url || '#'}
                            target="_blank"
                            rel="noreferrer"
                            title="X / Twitter"
                            aria-label="X / Twitter"
                            className="px-2 py-1 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-brand/40 text-[11px] text-fg-2 hover:text-fg transition-colors"
                          >
                            𝕏
                          </a>
                        )}
                        {inspectedLead.facebook_url && (
                          <a
                            href={inspectedLead.facebook_url}
                            target="_blank"
                            rel="noreferrer"
                            title="Facebook"
                            aria-label="Facebook"
                            className="px-2 py-1 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-brand/40 text-[11px] text-fg-2 hover:text-fg transition-colors"
                          >
                            fb
                          </a>
                        )}
                        {inspectedLead.github_url && (
                          <a
                            href={inspectedLead.github_url}
                            target="_blank"
                            rel="noreferrer"
                            title="GitHub"
                            aria-label="GitHub"
                            className="px-2 py-1 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-brand/40 text-[11px] text-fg-2 hover:text-fg transition-colors"
                          >
                            gh
                          </a>
                        )}

                        <div className="h-4 w-px bg-tint/[0.08] mx-1" />

                        <button
                          type="button"
                          onClick={() => {
                            const csv = formatDiscoveredLeadsCsv([inspectedLead], listTag);
                            triggerFileDownload(`${inspectedLead.domain || 'lead'}.csv`, csv, 'text/csv;charset=utf-8');
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-tint/[0.16] text-[11px] text-fg-2 hover:text-fg"
                        >
                          <Download className="w-3 h-3" />
                          <span>CSV</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportJson(inspectedLead)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-tint/[0.16] text-[11px] text-fg-2 hover:text-fg"
                        >
                          <FileJson className="w-3 h-3" />
                          <span>JSON</span>
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setInspectedLeadId(null)}
                      className="text-fg-3 hover:text-fg p-1 rounded-md hover:bg-tint/[0.06] shrink-0"
                      aria-label="Close drawer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Sticky Tab Bar */}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="inline-flex items-center gap-1 rounded-lg bg-canvas border border-tint/[0.08] p-1">
                      <button
                        type="button"
                        onClick={() => setDrawerTab('details')}
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                          drawerTab === 'details' ? 'bg-brand-solid text-white' : 'text-fg-3 hover:text-fg'
                        }`}
                      >
                        Profile Details
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrawerTab('raw')}
                        className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                          drawerTab === 'raw' ? 'bg-brand-solid text-white' : 'text-fg-3 hover:text-fg'
                        }`}
                      >
                        Raw API JSON
                      </button>
                    </div>

                    {drawerTab === 'raw' && (
                      <button
                        type="button"
                        onClick={() =>
                          copyValue('raw-json', JSON.stringify(inspectedLead.raw_payload ?? inspectedLead, null, 2))
                        }
                        className="inline-flex items-center gap-1.5 rounded-md bg-surface-2 border border-tint/[0.08] hover:border-tint/[0.16] px-2.5 py-1 text-[11px] text-fg-2"
                      >
                        {copiedKey === 'raw-json' ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedKey === 'raw-json' ? 'Copied' : 'Copy JSON'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Scrollable Body */}
            {drawerTab === 'details' ? (
              <div className="flex-1 overflow-y-auto px-5 py-4 pb-28 space-y-4">
                {/* 1. Contact Channels Card */}
                <div className="rounded-xl bg-canvas border border-tint/[0.08] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium r text-fg-3">
                      Contact Channels
                    </span>
                    {inspectedLead.enriched_at && (
                      <span className="text-[10px] text-success">
                        Unlocked {new Date(inspectedLead.enriched_at).toLocaleTimeString()}
                      </span>
                    )}
                  </div>

                  {inspectedLead.record_kind === 'company' ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2 text-xs rounded-lg bg-surface-2 border border-tint/[0.08] px-3 py-2.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <Users className="w-4 h-4 text-warning shrink-0" />
                          <span className="text-fg">
                            Available Personal Emails:{' '}
                            <strong className="text-fg">
                              {inspectedLead.contacts_count ?? inspectedLead.company_email_counts?.personal ?? 0}
                            </strong>
                          </span>
                        </div>
                        {inspectedLead.company_email_counts?.generic ? (
                          <span className="text-[10px] text-fg-3">
                            +{inspectedLead.company_email_counts.generic} generic
                          </span>
                        ) : null}
                      </div>

                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-1 rounded-lg bg-surface-2 border border-tint/[0.08] p-0.5">
                            {[1, 3, 5, 10].map((cnt) => (
                              <button
                                key={cnt}
                                type="button"
                                onClick={() => setDomainContactLimit(cnt)}
                                className={`px-2.5 py-1 rounded-md text-[11px] transition-colors ${
                                  domainContactLimit === cnt
                                    ? 'bg-brand-solid text-white'
                                    : 'text-fg-3 hover:text-fg'
                                }`}
                              >
                                {cnt}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            disabled={enriching}
                            onClick={() => enrichLeadsBatch([inspectedLead], 'email_only', domainContactLimit)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-xs font-medium text-white shrink-0"
                          >
                            <Users className="w-3.5 h-3.5" />
                            <span>{enriching ? 'Pulling...' : `Pull contacts (up to ${domainContactLimit})`}</span>
                          </button>
                        </div>
                        <p className="text-[11px] text-fg-3">
                          Finds work emails at this company that match your job filters. Each one costs{' '}
                          {revealPrice(inspectedLead, 'email_only')}.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Email(s) */}
                      {(() => {
                        const emailsToShow =
                          inspectedLead.all_emails && inspectedLead.all_emails.length > 0
                            ? inspectedLead.all_emails
                            : inspectedLead.email && !inspectedLead.email.startsWith('preview+')
                            ? [{ address: inspectedLead.email, status: inspectedLead.email_status || undefined }]
                            : [];

                        if (emailsToShow.length > 0) {
                          return (
                            <div className="space-y-1.5">
                              {emailsToShow.map((em, idx) => (
                                <div
                                  key={em.address}
                                  className="flex items-center justify-between gap-2 w-full rounded-lg bg-success/10 px-3 py-2 min-w-0"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Mail className="w-4 h-4 text-success shrink-0" />
                                    <span className="text-xs text-success truncate">{em.address}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {idx === 0 && inspectedLead.email_confidence != null && (
                                      <span className="px-1.5 py-0.5 rounded bg-success/20 text-[10px] text-success">
                                        {inspectedLead.email_confidence}%
                                      </span>
                                    )}
                                    <span className="px-1.5 py-0.5 rounded bg-success/20 text-[10px] text-success">
                                      {em.status || inspectedLead.email_status || em.type || 'verified'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => copyValue(`drawer-email-${idx}`, em.address, 'Email copied to clipboard')}
                                      className="p-1 rounded hover:bg-success/20 text-success"
                                      aria-label="Copy Email"
                                    >
                                      {copiedKey === `drawer-email-${idx}` ? (
                                        <Check className="w-3.5 h-3.5" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          );
                        }

                        return (
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <Lock className="w-4 h-4 text-fg-3 shrink-0" />
                              <span className="text-fg-2 truncate">
                                {isPdlEmailMasked(inspectedLead)
                                  ? 'PDL Starter masks raw email'
                                  : inspectedLead.has_email_available
                                  ? 'Email available to reveal'
                                  : 'Email not revealed'}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={enriching}
                              onClick={() => enrichLeadsBatch([inspectedLead], 'email_only')}
                              title={
                                isPdlEmailMasked(inspectedLead)
                                  ? 'PDL Free plans obscure emails to true/false. Unlocks via Hunter or Apollo.'
                                  : undefined
                              }
                              className="px-2.5 py-1 rounded-md bg-brand-solid hover:bg-brand-solid-hover disabled:opacity-50 text-[11px] font-medium text-white shrink-0"
                            >
                              {enriching
                                ? 'Revealing...'
                                : `Reveal email (${revealPrice(inspectedLead, 'email_only')})`}
                            </button>
                          </div>
                        );
                      })()}

                      {/* Direct / Mobile Phone(s) */}
                      {(() => {
                        const phonesToShow =
                          inspectedLead.all_phones && inspectedLead.all_phones.length > 0
                            ? inspectedLead.all_phones
                            : inspectedLead.phone_numbers && inspectedLead.phone_numbers.length > 0
                            ? inspectedLead.phone_numbers
                            : inspectedLead.phone
                            ? [{ number: inspectedLead.phone, type: 'direct' }]
                            : [];

                        if (phonesToShow.length > 0) {
                          return (
                            <div className="space-y-1.5">
                              {phonesToShow.map((ph, idx) => (
                                <div
                                  key={ph.number}
                                  className="flex items-center justify-between gap-2 w-full rounded-lg bg-success/10 px-3 py-2 min-w-0"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Phone className="w-4 h-4 text-success shrink-0" />
                                    <span className="text-xs text-success truncate">{ph.number}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span className="px-1.5 py-0.5 rounded bg-success/20 text-[10px] text-success capitalize">
                                      {ph.type || 'direct'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => copyValue(`drawer-phone-${idx}`, ph.number, 'Phone copied to clipboard')}
                                      className="p-1 rounded hover:bg-success/20 text-success"
                                      aria-label="Copy Phone"
                                    >
                                      {copiedKey === `drawer-phone-${idx}` ? (
                                        <Check className="w-3.5 h-3.5" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          );
                        }

                        const pdlPhoneMasked = isPdlPhoneMasked(inspectedLead);
                        return (
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <Phone className="w-4 h-4 text-fg-3 shrink-0" />
                              <span className="text-fg-2 truncate">
                                {inspectedLead.phone_status === 'pending'
                                  ? 'Async Apollo phone job queued'
                                  : pdlPhoneMasked
                                  ? 'PDL Starter masks phone (unlock via Apollo)'
                                  : inspectedLead.has_phone_available
                                  ? 'Direct phone available'
                                  : 'Phone not revealed'}
                              </span>
                            </div>

                            {inspectedLead.phone_status === 'pending' && inspectedLead.phone_poll_request_id ? (
                              <button
                                type="button"
                                disabled={pollingPhone}
                                onClick={() => handleCheckPhoneStatus(inspectedLead)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-warning/15 border border-warning/40 hover:border-warning disabled:opacity-50 text-[11px] font-medium text-warning shrink-0"
                              >
                                <RefreshCw className={`w-3 h-3 ${pollingPhone ? 'animate-spin' : ''}`} />
                                <span>{pollingPhone ? 'Checking...' : 'Phone Pending (Check Status)'}</span>
                              </button>
                            ) : (
                              inspectedLead.source_provider !== 'hunter' && (
                                <button
                                  type="button"
                                  disabled={enriching}
                                  onClick={() => enrichLeadsBatch([inspectedLead], 'phone_only')}
                                  className="px-2.5 py-1 rounded-md bg-surface-2 border border-tint/[0.12] hover:border-brand/50 disabled:opacity-50 text-[11px] font-medium text-fg shrink-0"
                                >
                                  {enriching
                                    ? 'Revealing...'
                                    : `Reveal phone (${revealPrice(inspectedLead, 'phone_only')})`}
                                </button>
                              )
                            )}
                          </div>
                        );
                      })()}

                      {inspectedLead.company_phone && (
                        <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 border border-tint/[0.08] px-3 py-1.5 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <Building2 className="w-3.5 h-3.5 text-fg-3 shrink-0" />
                            <span className="text-fg-2 truncate">{inspectedLead.company_phone}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[10px] text-fg-3">Company HQ</span>
                            <button
                              type="button"
                              onClick={() =>
                                copyValue('drawer-hq-phone', inspectedLead.company_phone!, 'Company phone copied')
                              }
                              className="p-1 text-fg-3 hover:text-fg"
                              aria-label="Copy Company Phone"
                            >
                              {copiedKey === 'drawer-hq-phone' ? (
                                <Check className="w-3 h-3 text-success" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Data Availability Signals on Preview */}
                {inspectedLead.availability && !isLeadEnriched(inspectedLead) && inspectedLead.record_kind !== 'company' && (
                  <div className="rounded-xl bg-canvas border border-tint/[0.08] p-4 space-y-2">
                    <div className="text-[11px] font-medium r text-fg-3">
                      Available on Reveal
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      {inspectedLead.availability.has_city && (
                        <span className="px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-fg-2">City ✓</span>
                      )}
                      {inspectedLead.availability.has_state && (
                        <span className="px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-fg-2">State ✓</span>
                      )}
                      {inspectedLead.availability.has_country && (
                        <span className="px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-fg-2">Country ✓</span>
                      )}
                      {inspectedLead.availability.has_industry && (
                        <span className="px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-fg-2">Industry ✓</span>
                      )}
                      {inspectedLead.availability.has_employee_count && (
                        <span className="px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-fg-2">Headcount ✓</span>
                      )}
                      {inspectedLead.availability.has_revenue && (
                        <span className="px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-fg-2">Revenue ✓</span>
                      )}
                      {formatRefreshedMonth(inspectedLead.availability.last_refreshed_at) && (
                        <span className="px-2 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-success">
                          Refreshed {formatRefreshedMonth(inspectedLead.availability.last_refreshed_at)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* 2. Profile & Firmographics Card */}
                {(() => {
                  const isComp = inspectedLead.record_kind === 'company';
                  const rows = [
                    ...(isComp
                      ? [
                          { icon: Building2, label: 'Company Name', value: asCleanString(inspectedLead.company) || asCleanString(inspectedLead.full_name) },
                          {
                            icon: Users,
                            label: 'Available Personal Emails',
                            value: String(inspectedLead.contacts_count ?? inspectedLead.company_email_counts?.personal ?? 0),
                            mono: true,
                          },
                        ]
                      : [
                          { icon: User, label: 'Full Name', value: asCleanString(inspectedLead.full_name) },
                          { icon: Briefcase, label: 'Title', value: asCleanString(inspectedLead.title) },
                          { icon: Award, label: 'Seniority', value: asCleanString(inspectedLead.seniority) },
                          { icon: Layers, label: 'Department', value: asCleanString(inspectedLead.department) },
                          {
                            icon: Building2,
                            label: 'Company',
                            value: asCleanString(inspectedLead.company),
                          },
                        ]),
                    { icon: Globe, label: 'Domain', value: asCleanString(inspectedLead.domain), mono: true },
                    { icon: MapPin, label: 'Location', value: asCleanString(inspectedLead.location) },
                    {
                      icon: MapPin,
                      label: 'Company HQ',
                      value:
                        asCleanString(inspectedLead.company_location) &&
                        inspectedLead.company_location !== inspectedLead.location
                          ? inspectedLead.company_location
                          : undefined,
                    },
                    { icon: Factory, label: 'Industry', value: asCleanString(inspectedLead.industry) },
                    {
                      icon: Users,
                      label: 'Company Size',
                      value:
                        inspectedLead.employee_count != null
                          ? `${inspectedLead.employee_count} employees`
                          : asCleanString(inspectedLead.company_size),
                      mono: true,
                    },
                    { icon: DollarSign, label: 'Annual Revenue', value: asCleanString(inspectedLead.annual_revenue), mono: true },
                    {
                      icon: Calendar,
                      label: 'Founded Year',
                      value: inspectedLead.founded_year ? String(inspectedLead.founded_year) : undefined,
                      mono: true,
                    },
                    { icon: TrendingUp, label: 'Funding Stage', value: asCleanString(inspectedLead.funding_stage) },
                    {
                      icon: Briefcase,
                      label: 'Experience',
                      value:
                        inspectedLead.inferred_years_experience != null
                          ? `${inspectedLead.inferred_years_experience} years`
                          : undefined,
                      mono: true,
                    },
                    { icon: DollarSign, label: 'Est. Salary', value: asCleanString(inspectedLead.inferred_salary), mono: true },
                  ].filter((r) => Boolean(r.value));

                  return (
                    <div className="rounded-xl bg-canvas border border-tint/[0.08] p-4 space-y-2.5 text-xs">
                      <div className="text-[11px] font-medium r text-fg-3">
                        Profile &amp; Firmographics
                      </div>
                      {asCleanString(inspectedLead.summary) && (
                        <p className="text-xs text-fg-2 leading-relaxed bg-surface-2 border border-tint/[0.06] rounded-lg p-2.5">
                          {inspectedLead.summary}
                        </p>
                      )}
                      {rows.map((item) => {
                        const Icon = item.icon;
                        return (
                          <div
                            key={item.label}
                            className="flex items-center justify-between gap-3 py-1 border-b border-tint/[0.05] last:border-b-0"
                          >
                            <span className="inline-flex items-center gap-1.5 text-fg-3 shrink-0">
                              <Icon className="w-3.5 h-3.5 text-fg-3" />
                              <span>{item.label}</span>
                            </span>
                            <span className={`text-fg truncate text-right ${item.mono ? 'font-mono' : ''}`}>
                              {item.value}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* 3. Work Experience Card */}
                {inspectedLead.experience && inspectedLead.experience.length > 0 && (
                  <div className="rounded-xl bg-canvas border border-tint/[0.08] p-4 space-y-2.5 text-xs">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium r text-fg-3">
                      <Briefcase className="w-3.5 h-3.5 text-fg-3" />
                      <span>Work Experience</span>
                    </div>
                    <div className="space-y-2">
                      {inspectedLead.experience.map((exp, idx) => (
                        <div
                          key={`${exp.company}-${exp.title}-${idx}`}
                          className="flex items-start justify-between gap-2 rounded-lg bg-surface-2 border border-tint/[0.06] px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-fg truncate">
                              {exp.title || 'Role'}
                              {exp.is_primary && (
                                <span className="ml-1.5 px-1.5 py-0.2 rounded bg-brand/15 text-brand text-[10px]">
                                  Current
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-fg-3 truncate">{exp.company || '—'}</div>
                          </div>
                          {(exp.start_date || exp.end_date) && (
                            <span className="text-[10px] text-fg-3 shrink-0 tabular-nums">
                              {exp.start_date || '?'} – {exp.end_date || 'Present'}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 4. Education, Skills & Technologies Card */}
                {((inspectedLead.education && inspectedLead.education.length > 0) ||
                  (inspectedLead.skills && inspectedLead.skills.length > 0) ||
                  (inspectedLead.technologies && inspectedLead.technologies.length > 0) ||
                  (inspectedLead.keywords && inspectedLead.keywords.length > 0) ||
                  (inspectedLead.languages && inspectedLead.languages.length > 0)) && (
                  <div className="rounded-xl bg-canvas border border-tint/[0.08] p-4 space-y-3 text-xs">
                    <div className="text-[11px] font-medium r text-fg-3">
                      Education, Skills &amp; Technologies
                    </div>

                    {inspectedLead.education && inspectedLead.education.length > 0 && (
                      <div className="space-y-1.5">
                        {inspectedLead.education.map((ed, idx) => (
                          <div
                            key={`${ed.school}-${idx}`}
                            className="flex items-start justify-between gap-2 rounded-lg bg-surface-2 border border-tint/[0.06] px-3 py-2"
                          >
                            <div className="flex items-start gap-2 min-w-0">
                              <GraduationCap className="w-3.5 h-3.5 text-fg-3 mt-0.5 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-fg font-medium truncate">{ed.school || 'University'}</div>
                                {(ed.degrees?.length || ed.majors?.length) && (
                                  <div className="text-[11px] text-fg-3 truncate">
                                    {[...(ed.degrees || []), ...(ed.majors || [])].join(' · ')}
                                  </div>
                                )}
                              </div>
                            </div>
                            {ed.end_date && (
                              <span className="text-[10px] text-fg-3 shrink-0">{ed.end_date}</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {inspectedLead.skills && inspectedLead.skills.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-fg-3">
                          <Sparkles className="w-3 h-3 text-fg-3" />
                          <span>Skills</span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {inspectedLead.skills.map((s) => (
                            <span
                              key={s}
                              className="px-1.5 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-2"
                            >
                              {s}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {inspectedLead.technologies && inspectedLead.technologies.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-fg-3">
                          <Cpu className="w-3 h-3 text-fg-3" />
                          <span>Technologies</span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {inspectedLead.technologies.slice(0, 14).map((t) => (
                            <span
                              key={t}
                              className="px-1.5 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-2"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {inspectedLead.keywords && inspectedLead.keywords.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-fg-3">
                          <Tag className="w-3 h-3 text-fg-3" />
                          <span>Keywords</span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {inspectedLead.keywords.slice(0, 10).map((kw) => (
                            <span
                              key={kw}
                              className="px-1.5 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-2"
                            >
                              {kw}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {inspectedLead.languages && inspectedLead.languages.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-fg-3">
                          <Languages className="w-3 h-3 text-fg-3" />
                          <span>Languages</span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {inspectedLead.languages.map((lang) => (
                            <span
                              key={lang}
                              className="px-1.5 py-0.5 rounded bg-surface-2 border border-tint/[0.08] text-[10px] text-fg-2"
                            >
                              {lang}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 5. Verification & Data Sources Card */}
                {(inspectedLead.email_confidence != null ||
                  inspectedLead.email_verified_at ||
                  (inspectedLead.sources && inspectedLead.sources.length > 0)) && (
                  <div className="rounded-xl bg-canvas border border-tint/[0.08] p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium r text-fg-3">
                        <ShieldCheck className="w-3.5 h-3.5 text-success" />
                        <span>Verification &amp; Data Sources</span>
                      </span>
                      {inspectedLead.email_confidence != null && (
                        <span className="px-2 py-0.5 rounded bg-success/15 text-[11px] text-success tabular-nums">
                          Confidence: {inspectedLead.email_confidence}%
                        </span>
                      )}
                    </div>
                    {inspectedLead.email_verified_at && (
                      <div className="text-[11px] text-fg-3">
                        Verified on: <span className="text-fg">{inspectedLead.email_verified_at}</span>
                      </div>
                    )}
                    {inspectedLead.sources && inspectedLead.sources.length > 0 && (
                      <div className="space-y-1">
                        {inspectedLead.sources.map((src, idx) => (
                          <div
                            key={`${src.uri}-${idx}`}
                            className="flex items-center justify-between gap-2 rounded bg-surface-2 border border-tint/[0.06] px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="text-fg-2 truncate">{src.domain || src.uri}</span>
                            {src.uri && (
                              <a
                                href={src.uri}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-brand hover:underline shrink-0"
                              >
                                <span>Source</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* 6. What this provider costs, in the workspace's credits */}
                {(() => {
                  const own = (inspectedLead.source_provider?.toLowerCase() || 'apollo') as LeadGenProviderId;
                  const id = ALL_LIVE_PROVIDERS.some((p) => p.id === own) ? own : ('apollo' as LeadGenProviderId);
                  const fee = searchFeeCredits(id, searchRates);
                  const email = revealCost(id, 'email_only');
                  const phone = revealCost(id, 'phone_only');
                  return (
                    <div className="rounded-xl bg-canvas border border-tint/[0.08] p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-fg-3">Your credits with {providerName(id)}</span>
                        {inspectedLead.credits_used != null && (
                          <span className="px-2 py-0.5 rounded bg-brand/15 text-[10px] text-brand tabular-nums">
                            <CreditCoin size={11} className="mr-1" />
                            Credits Used: {inspectedLead.credits_used}
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                        {[
                          ['Search', fee && isSearchFeeProvider(id) ? `${fee} cr per ${SEARCH_FEE_PEOPLE[id]} people` : 'Free'],
                          ['Email', email ? `Up to ${email} cr` : 'Not offered'],
                          ['Phone', phone ? `Up to ${phone} cr` : 'Not offered'],
                        ].map(([label, value]) => (
                          <div key={label} className="p-2 rounded-lg bg-surface-2 border border-tint/[0.08]">
                            <div className="text-fg-3">{label}</div>
                            <div className="text-fg mt-0.5">{value}</div>
                          </div>
                        ))}
                      </div>
                      <p className="text-[11px] text-fg-3">
                        Contacts are charged only when found, and never twice for one you already have.
                      </p>
                    </div>
                  );
                })()}
              </div>
            ) : (
              <pre className="flex-1 overflow-y-auto px-5 py-4 pb-28 bg-canvas text-[11px] font-mono text-fg-2">
                {JSON.stringify(inspectedLead.raw_payload ?? inspectedLead, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

type PreviewLinks = ReturnType<typeof buildPreviewLinks>;
type LinkProvider = 'apollo' | 'hunter' | 'pdl' | 'prospeo' | 'forager';

const PROVIDER_LINKS_SEEN_KEY = 'sp.leadDiscover.providerLinksSeen';

/** A clearly visible checkbox for table rows. Filled brand colour when ticked. */
export function SelectBox({
  checked,
  indeterminate = false,
  onToggle,
  label,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onToggle: () => void;
  label: string;
}) {
  const on = checked || indeterminate;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={label}
      onClick={onToggle}
      className="group/cb -m-1.5 inline-flex items-center justify-center rounded-md p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
    >
      <span
        className={`inline-flex h-4 w-4 items-center justify-center rounded-[5px] border-[1.5px] transition-colors ${
          on
            ? 'border-brand-solid bg-brand-solid text-white'
            : 'border-fg-3 bg-surface group-hover/cb:border-brand'
        }`}
      >
        {indeterminate ? (
          <span className="h-[2px] w-2 rounded bg-white" />
        ) : checked ? (
          <Check className="h-3 w-3" strokeWidth={3} />
        ) : null}
      </span>
    </button>
  );
}

/**
 * Compact "open this search on the provider's site" row. Each provider is one chip
 * with Copy and Open buttons; the long URL, prompt or SQL only shows when the
 * chip is clicked, so the page stays clean.
 */
export function ProviderLinksBar({
  links,
  copiedKey,
  toast,
  onCopy,
}: {
  links: PreviewLinks;
  copiedKey: string | null;
  toast: string | null;
  onCopy: (key: string, value: string, toastMessage?: string) => void;
}) {
  const [expanded, setExpanded] = useState<LinkProvider | null>(null);
  const [isNew, setIsNew] = useState(false);

  useEffect(() => {
    try {
      setIsNew(window.localStorage.getItem(PROVIDER_LINKS_SEEN_KEY) !== '1');
    } catch {
      setIsNew(false);
    }
  }, []);

  const markSeen = () => {
    if (!isNew) return;
    setIsNew(false);
    try {
      window.localStorage.setItem(PROVIDER_LINKS_SEEN_KEY, '1');
    } catch {
      /* storage unavailable */
    }
  };

  const items: Array<{
    id: LinkProvider;
    name: string;
    label: string;
    copyKey: string;
    value: string;
    openUrl: string;
    copyToast: string;
    openToast: string;
    hint: string;
  }> = [];

  if (links.apollo) {
    items.push({
      id: 'apollo',
      name: 'Apollo',
      label: 'Search link',
      copyKey: 'apollo-url',
      value: links.apollo.url,
      openUrl: links.apollo.url,
      copyToast: 'Apollo link copied',
      openToast: 'Apollo link copied, opening Apollo People search',
      hint: 'Opens Apollo People search with these filters. Sign in to Apollo first.',
    });
  }
  if (links.hunter) {
    items.push({
      id: 'hunter',
      name: 'Hunter',
      label: 'AI search prompt',
      copyKey: 'hunter-prompt',
      value: links.hunter.aiPrompt,
      openUrl: links.hunter.domainSearchUrl || links.hunter.url,
      copyToast: 'Hunter prompt copied',
      openToast: 'Prompt copied. Paste it into Hunter Discover',
      hint: links.hunter.domainSearchUrl
        ? 'Opens Hunter Domain Search for this company.'
        : 'Opens Hunter Discover. Paste the copied prompt into its AI search box.',
    });
  }
  if (links.pdl) {
    items.push({
      id: 'pdl',
      name: 'PDL',
      label: 'SQL query',
      copyKey: 'pdl-sql',
      value: links.pdl.sqlQuery,
      openUrl: links.pdl.url,
      copyToast: 'PDL SQL copied',
      openToast: 'SQL copied. Paste it into the PDL Query Builder',
      hint: 'Opens the PDL Query Builder. Paste the copied SQL there.',
    });
  }
  for (const id of ['prospeo', 'forager'] as const) {
    const target = links[id];
    if (!target) continue;
    const name = id === 'prospeo' ? 'Prospeo' : 'Forager';
    items.push({
      id,
      name,
      label: 'Filter list',
      copyKey: `${id}-filters`,
      value: target.filterList,
      openUrl: target.url,
      copyToast: `${name} filters copied`,
      openToast: `Filters copied. Set them on ${name}'s search page`,
      hint: `Opens ${name}'s people search. ${name} can't take filters from a link, so set these there. Sign in to ${name} first.`,
    });
  }

  if (items.length === 0) return null;
  const open = items.find((i) => i.id === expanded) || null;

  return (
    <section
      data-guide="lead-provider-links"
      className="bg-surface border border-tint/[0.08] rounded-xl px-3 py-2 min-w-0"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-fg-3">
          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Open on provider site</span>
          <InfoHoverCard
            title="Run this search on the provider's own site"
            description="Apollo opens with your filters already applied. The others can't take filters in a link, so we copy a ready prompt, SQL query or filter list for you to use there. Click a provider to see exactly what gets copied."
            side="bottom"
            align="start"
          />
          {isNew && (
            <span className="rounded-full bg-brand/10 px-1.5 py-px text-[10px] font-semibold text-brand">New</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Provider links">
          {items.map((item) => {
            const isOpen = expanded === item.id;
            const copied = copiedKey === item.copyKey;
            return (
              <div
                key={item.id}
                className={`inline-flex items-center rounded-lg border transition-colors ${
                  isOpen ? 'border-brand/40 bg-brand/5' : 'border-tint/[0.1] bg-surface-2 hover:border-tint/[0.2]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    markSeen();
                    setExpanded(isOpen ? null : item.id);
                  }}
                  aria-expanded={isOpen}
                  title={`Show the ${item.label.toLowerCase()} for ${item.name}`}
                  className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 text-[11px] font-medium text-fg"
                >
                  <ProviderLogo provider={item.id} className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.name}</span>
                  <ChevronDown
                    className={`w-3 h-3 text-fg-3 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>
                <span className="h-4 w-px bg-tint/[0.1]" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => {
                    markSeen();
                    onCopy(item.copyKey, item.value, item.copyToast);
                  }}
                  aria-label={`Copy ${item.name} ${item.label.toLowerCase()}`}
                  title={`Copy ${item.label.toLowerCase()}`}
                  className="p-1.5 text-fg-3 hover:text-fg"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    markSeen();
                    onCopy(item.copyKey, item.value, item.openToast);
                    window.open(item.openUrl, '_blank', 'noopener,noreferrer');
                  }}
                  aria-label={`Copy and open ${item.name}`}
                  title={`Copy and open ${item.name}`}
                  className="p-1.5 pr-2 text-fg-3 hover:text-brand"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>

        {toast && (
          <span className="text-[11px] text-brand" role="status">
            {toast}
          </span>
        )}
      </div>

      {open && (
        <div className="mt-2 rounded-lg bg-surface-2 border border-tint/[0.08] px-3 py-2.5 space-y-1.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-fg-2">
              {open.name} {open.label.toLowerCase()}
            </span>
            <button
              type="button"
              onClick={() => setExpanded(null)}
              className="text-[11px] text-fg-3 hover:text-fg"
            >
              Hide
            </button>
          </div>
          <p className="font-mono text-[11px] leading-relaxed text-fg-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-h-32 overflow-y-auto">
            {open.value}
          </p>
          <p className="text-[10px] text-fg-3">{open.hint}</p>
        </div>
      )}
    </section>
  );
}
