import type {
  EmailGuideResourceLink,
  EmailGuideStepId,
  EmailGuideSubStep,
  EmailSetupManualFlags,
  EmailSetupStatus,
} from './types';
import { isLeadDiscoveryEnabled } from '@/lib/lead-gen/feature-flag';

export type EmailAppTab =
  | 'fleet'
  | 'leads'
  | 'campaigns'
  | 'reports'
  | 'unibox'
  | 'agents';

export interface EmailGuideStep {
  id: EmailGuideStepId;
  order: number;
  title: string;
  subtitle: string;
  estimatedMinutes: number;
  targetTab: EmailAppTab;
  targetGuideAttr: string;
  subSteps?: EmailGuideSubStep[];
  resourceLinks?: EmailGuideResourceLink[];
  secondaryRoute?: {
    label: string;
    href: string;
  };
  instructions: string[];
  proTip: string;
  kbArticleSlugs: string[];
  aiPrompt: string;
  actionLabel: string;
  manualConfirm?: {
    flag: keyof EmailSetupManualFlags;
    label: string;
  };
  isComplete: (status: EmailSetupStatus) => boolean;
  needsAttention?: (status: EmailSetupStatus) => string | null;
}

export const EMAIL_GUIDE_STEPS: EmailGuideStep[] = [
  {
    id: 'connect-inbox',
    order: 1,
    title: 'Connect a Sending Inbox',
    subtitle: 'Link the mailbox your emails will be sent from (Google, Outlook or any other provider)',
    estimatedMinutes: 2,
    targetTab: 'fleet',
    targetGuideAttr: 'email-connect-inbox',
    subSteps: [
      {
        id: '1a-oauth-app',
        title: '1a. Sign in with Google, or use an app password',
        detail: 'Connect Google Workspace via OAuth 2.0 or a 16-character Gmail App Password.',
        targetGuideAttr: 'email-connect-inbox',
        actionLabel: 'Open Connect Inbox',
      },
      {
        id: '1b-smtp-imap',
        title: '1b. Other email providers (SMTP / IMAP settings)',
        detail: 'Use a Quick Provider Preset (Outlook, Zoho, Hostinger, Ethereal) or enter SMTP/IMAP host & port.',
        targetGuideAttr: 'email-connect-inbox',
        actionLabel: 'Configure SMTP / IMAP',
      },
    ],
    instructions: [
      'Open Email Accounts and click Connect Inbox.',
      'Choose Google OAuth 2.0 (recommended for teams), Gmail App Password, or Custom SMTP/IMAP.',
      'Enable Slow Ramp so new domains warm up gradually from 2 sends/day.',
      'Verify the inbox status badge shows Connected.',
    ],
    proTip:
      'Credentials are encrypted at rest with AES-256-GCM. Use at least 2–3 inboxes with Slow Ramp enabled so volume scales safely.',
    kbArticleSlugs: ['email-account-connection-oauth-smtp'],
    resourceLinks: [
      { label: 'Open Email Accounts', href: '/dashboard/email?tab=fleet' },
      {
        label: 'Google Workspace Admin API Controls',
        href: 'https://admin.google.com/ac/owl/list?tab=configuredApps',
        external: true,
      },
      {
        label: 'Google Account App Passwords',
        href: 'https://myaccount.google.com/apppasswords',
        external: true,
      },
    ],
    aiPrompt: 'How do I connect a Google Workspace or custom SMTP inbox to ScalePods?',
    actionLabel: 'Go to Email Accounts',
    isComplete: (status) => status.inboxes.active > 0,
    needsAttention: (status) =>
      status.inboxes.needsAttention > 0
        ? `${status.inboxes.needsAttention} inbox${status.inboxes.needsAttention === 1 ? '' : 'es'} need reconnecting`
        : null,
  },
  {
    id: 'dns-deliverability',
    order: 2,
    title: 'Check Your Domain Is Set Up to Send',
    subtitle: 'Make sure your emails land in inboxes, not spam (SPF, DKIM, DMARC records)',
    estimatedMinutes: 2,
    targetTab: 'fleet',
    targetGuideAttr: 'email-dns-tracking',
    instructions: [
      'Run the DNS Health check on your connected inbox to verify SPF, DKIM, and DMARC.',
      'Add a Custom Tracking Domain (e.g., track.yourdomain.com) pointing to the ScalePods CNAME target.',
      'Verify the CNAME record so open/click links use your own domain reputation.',
    ],
    proTip:
      'Custom tracking domains prevent shared-domain reputation bleed and significantly boost primary inbox placement.',
    kbArticleSlugs: ['dns-spf-dkim-dmarc-deliverability'],
    resourceLinks: [
      { label: 'Open Custom Tracking Domains', href: '/dashboard/email?tab=fleet' },
      {
        label: 'MXToolbox SPF / DKIM / DMARC Check',
        href: 'https://mxtoolbox.com/SuperTool.aspx',
        external: true,
      },
    ],
    aiPrompt: 'Walk me through setting up SPF, DKIM, DMARC, and a custom tracking domain.',
    actionLabel: 'Check DNS & Tracking',
    manualConfirm: {
      flag: 'dnsVerified',
      label: "I've verified SPF/DKIM/DMARC records externally",
    },
    isComplete: (status) =>
      status.trackingDomains.verified > 0 ||
      status.inboxes.dnsHealthyCount > 0 ||
      status.manualFlags.dnsVerified,
  },
  {
    id: 'add-leads',
    order: 3,
    title: 'Add or Discover Leads',
    subtitle: 'Upload a spreadsheet, paste contacts, or find new people who fit your ideal customer',
    estimatedMinutes: 2,
    targetTab: 'leads',
    targetGuideAttr: 'email-add-leads',
    subSteps: [
      {
        id: '3a-import-leads',
        title: '3a. Import or Add Leads',
        detail: 'Upload a CSV/Excel file, paste contacts, or load a public Google Sheet.',
        targetGuideAttr: 'email-add-leads',
        actionLabel: 'Open Add Leads',
      },
      {
        id: '3b-verify-emails',
        title: '3b. Check emails are valid (0.5 credit per new email)',
        detail: 'Select unverified leads and run Reoon checks; 30-day cached leads are free.',
        targetGuideAttr: 'email-verify-leads',
        actionLabel: 'Locate Verify Leads',
      },
    ],
    secondaryRoute:
      isLeadDiscoveryEnabled()
        ? { label: 'Open Lead Discovery', href: '/dashboard/leads/discover' }
        : undefined,
    instructions: [
      'Open Master Leads CRM (or Lead Discovery) to bring prospects into your workspace.',
      'Upload a CSV, map First Name, Company, and Email columns, or save leads from ICP Waterfall.',
      'People on your blocklist are skipped automatically.',
    ],
    proTip:
      'Reoon verification costs 0.5 cr per new email; leads verified within the last 30 days are cached and free (0 cr).',
    kbArticleSlugs: ['lead-management-and-discovery'],
    resourceLinks: [
      { label: 'Open Leads CRM', href: '/dashboard/email?tab=leads' },
      ...(isLeadDiscoveryEnabled()
        ? [{ label: 'Open Lead Discovery', href: '/dashboard/leads/discover' }]
        : []),
    ],
    aiPrompt: 'How do I import leads and keep people on my blocklist out?',
    actionLabel: 'Open Leads CRM',
    isComplete: (status) => status.leads.total > 0 || status.leads.inCampaigns > 0,
  },
  {
    id: 'create-campaign',
    order: 4,
    title: 'Create Campaign & Sequence',
    subtitle: 'Write your first email and follow-ups, test versions, and choose when they send',
    estimatedMinutes: 2,
    targetTab: 'campaigns',
    targetGuideAttr: 'email-create-campaign',
    subSteps: [
      {
        id: '4a-create-campaign',
        title: '4a. Create Campaign',
        detail: 'Name your campaign and open it in the Campaign Editor.',
        targetGuideAttr: 'email-create-campaign',
        actionLabel: 'Create Campaign',
      },
      {
        id: '4b-sequence-variants',
        title: '4b. Write your emails and follow-ups',
        detail: 'Add Step 1+ copy, {{RANDOM | Hi | Hello}} Spintax, A/B variants, and wait delays in Editor.',
        targetGuideAttr: 'email-campaign-sequence',
        targetSubTab: 'editor',
        actionLabel: 'Open Sequence Editor',
      },
      {
        id: '4c-assign-inboxes',
        title: '4c. Assign Sending Inboxes',
        detail: 'Select active sending inboxes in Settings so outbound volume rotates safely.',
        targetGuideAttr: 'email-campaign-inboxes',
        targetSubTab: 'settings',
        actionLabel: 'Open Inbox Assignment',
      },
      {
        id: '4d-schedule-window',
        title: '4d. Choose sending days and hours',
        detail: 'Configure active days, sending hours, IANA timezone, and daily cap in Settings.',
        targetGuideAttr: 'email-campaign-schedule',
        targetSubTab: 'settings',
        actionLabel: 'Open Schedule & Limits',
      },
    ],
    instructions: [
      'Click New Campaign and assign your connected sending inbox(es).',
      'Add Step 1 + a 2–3 day follow-up step using {{RANDOM | Hi | Hello}} Spintax and A/B variants.',
      'Set your sending window, IANA timezone, and daily send cap.',
    ],
    proTip:
      'Keep "Stop on reply" and the one-click unsubscribe header turned on, and check contacts against your blocklist before sending.',
    kbArticleSlugs: ['campaigns-sequences-delays-limits', 'spintax-variables-ab-testing'],
    resourceLinks: [
      { label: 'Open Campaigns', href: '/dashboard/email?tab=campaigns' },
      { label: 'Open Settings & Blocklist', href: '/dashboard/email?tab=settings' },
    ],
    aiPrompt: 'How do Spintax, A/B variants, and sending windows work in ScalePods campaigns?',
    actionLabel: 'Open Campaigns',
    isComplete: (status) =>
      status.inboxes.active > 0 && status.campaigns.withInboxes > 0,
    needsAttention: (status) =>
      status.campaigns.withSteps > 0 && status.campaigns.withInboxes === 0
        ? 'Your campaign has no sending inbox yet. Assign at least one in Campaign Settings to finish this step.'
        : null,
  },
  {
    id: 'launch-campaign',
    order: 5,
    title: 'Launch and Keep an Eye on Results',
    subtitle: 'Start sending, then watch replies, bounces and unsubscribes',
    estimatedMinutes: 1,
    targetTab: 'campaigns',
    targetGuideAttr: 'email-launch-campaign',
    subSteps: [
      {
        id: '5a-enroll-activate',
        title: '5a. Add leads to the campaign and start it',
        detail: 'Attach leads to the campaign and switch status to Active to start dispatching.',
        targetGuideAttr: 'email-launch-campaign',
        targetSubTab: 'leads',
        actionLabel: 'Locate Launch Control',
      },
      {
        id: '5b-monitor-reports',
        title: '5b. Check reports and bounced emails',
        detail: 'Watch open/click rates, Hard vs. Soft bounce breakdown, and auto-pause protection.',
        targetGuideAttr: 'email-launch-campaign',
        actionLabel: 'Check Launch Status',
      },
    ],
    instructions: [
      'Enroll your leads into the campaign and switch the campaign status to Active.',
      'Monitor Bounce Breakdown (Hard vs. Soft) and Apple MPP-filtered opens in Reports.',
      'RFC 8058 one-click List-Unsubscribe headers protect your domain automatically.',
    ],
    proTip:
      'Set an auto-pause bounce threshold (e.g., 3% after 50 sends) and watch Apple MPP-filtered opens so your sender reputation stays protected.',
    kbArticleSlugs: ['bounce-analytics-and-apple-mpp', 'unsubscribe-rfc8058-and-blocklist'],
    resourceLinks: [
      { label: 'Open Deliverability Reports', href: '/dashboard/email?tab=reports' },
    ],
    aiPrompt: 'How do bounce protection, Apple MPP filtering, and RFC 8058 unsubscribe work?',
    actionLabel: 'Go to Launch Controls',
    isComplete: (status) =>
      status.campaigns.active > 0 || status.messaging.outboundSent > 0,
  },
  {
    id: 'unibox-ai',
    order: 6,
    title: 'Answer Replies with AI Help',
    subtitle: 'Read every reply in one inbox (Unibox) and let AI sort and draft answers',
    estimatedMinutes: 1,
    targetTab: 'unibox',
    targetGuideAttr: 'email-unibox-ai',
    instructions: [
      'Open Unibox to view unified inbound prospect replies, thread history, and CRM stages.',
      'Configure an AI Reply Agent (Draft Approval or Autopilot with reply delay) under AI Agents Hub.',
      'Enable OOO auto-reply detection so out-of-office messages resume cleanly later.',
    ],
    proTip:
      'Start AI Reply Agent in Draft Approval mode for your first 20 replies before switching to Autopilot with a natural reply delay.',
    kbArticleSlugs: ['unibox-and-ai-reply-agent', 'subsequences-and-ooo-auto-resume'],
    resourceLinks: [
      { label: 'Open Unibox', href: '/dashboard/email?tab=unibox' },
      { label: 'Configure AI Reply Agents', href: '/dashboard/email?tab=agents' },
    ],
    aiPrompt: 'How do I set up the AI Reply Agent and OOO auto-resume in Unibox?',
    actionLabel: 'Open Unibox',
    manualConfirm: {
      flag: 'uniboxReviewed',
      label: "I've reviewed Unibox & AI Reply settings",
    },
    isComplete: (status) =>
      (status.campaigns.active > 0 || status.messaging.outboundSent > 0) &&
      (status.messaging.inboundReplies > 0 || status.manualFlags.uniboxReviewed),
  },
];

export function getEmailGuideStep(stepId: EmailGuideStepId): EmailGuideStep {
  return EMAIL_GUIDE_STEPS.find((s) => s.id === stepId) ?? EMAIL_GUIDE_STEPS[0];
}

export function countCompletedEmailSteps(status: EmailSetupStatus): number {
  return EMAIL_GUIDE_STEPS.filter((s) => s.isComplete(status)).length;
}

const ROUTE_LABELS: Record<string, string> = {
  '/dashboard/email?tab=fleet': 'Open Email Accounts',
  '/dashboard/email?tab=campaigns': 'Open Campaigns',
  '/dashboard/email?tab=leads': 'Open Leads CRM',
  '/dashboard/email?tab=unibox': 'Open Unibox',
  '/dashboard/email?tab=reports': 'Open Reports',
  '/dashboard/email?tab=agents': 'Open AI Agents',
  '/dashboard/email?tab=settings': 'Open Settings',
  '/dashboard/leads/discover': 'Open Lead Discovery',
  '/dashboard/billing': 'Open Billing',
  '/dashboard/credentials': 'Open Credentials',
};

/**
 * Converts parenthesized or backticked raw `/dashboard/...` route tokens in KB markdown
 * into clickable Markdown links so users never see unclickable path code.
 */
export function linkifyInternalDashboardRoutes(markdown: string): string {
  const labelFor = (route: string) => ROUTE_LABELS[route] || `Open ${route}`;
  let out = String(markdown || '');

  // Replace parenthesized backticked routes: (`(/dashboard/...)` or `(`/dashboard/...`)`)
  out = out.replace(
    /\(`(\/dashboard\/[a-zA-Z0-9_/?=&-]+)`\)/g,
    (_m, route: string) => `([${labelFor(route)}](${route}))`
  );

  // Replace standalone backticked routes not already inside [label](url)
  out = out.replace(
    /`(\/dashboard\/[a-zA-Z0-9_/?=&-]+)`/g,
    (_m, route: string) => `[${labelFor(route)}](${route})`
  );

  return out;
}

/**
 * The next step the user should work on after `currentId`: the first incomplete
 * step that comes after it, wrapping round to earlier incomplete steps. Returns
 * null when every step is complete.
 */
export function getNextIncompleteEmailStep(
  currentId: EmailGuideStepId,
  status: EmailSetupStatus
): EmailGuideStep | null {
  const idx = EMAIL_GUIDE_STEPS.findIndex((s) => s.id === currentId);
  const ordered = [
    ...EMAIL_GUIDE_STEPS.slice(idx + 1),
    ...EMAIL_GUIDE_STEPS.slice(0, Math.max(idx, 0)),
  ];
  return ordered.find((s) => !s.isComplete(status)) ?? null;
}

/**
 * Label for the guide's main button. A step that needs attention (e.g. an inbox
 * that must be re-authorized) names the fix, so the user isn't sent somewhere
 * with a generic "Go to…" label.
 */
export function getEmailGuidePrimaryLabel(
  step: EmailGuideStep,
  status: EmailSetupStatus | null,
  subStepLabel?: string | null
): string {
  const attention = status && step.needsAttention ? step.needsAttention(status) : null;
  if (attention && step.id === 'connect-inbox') return 'Reconnect inbox';
  if (attention && step.id === 'create-campaign') return 'Assign a sending inbox';
  return subStepLabel || step.actionLabel;
}
