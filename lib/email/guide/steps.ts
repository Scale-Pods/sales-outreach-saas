import type { EmailGuideStepId, EmailSetupManualFlags, EmailSetupStatus } from './types';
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
    subtitle: 'Link Google Workspace, App Password, or custom SMTP/IMAP',
    estimatedMinutes: 2,
    targetTab: 'fleet',
    targetGuideAttr: 'email-connect-inbox',
    instructions: [
      'Open Email Accounts and click Connect Inbox.',
      'Choose Google OAuth 2.0 (recommended for teams), Gmail App Password, or Custom SMTP/IMAP.',
      'Enable Slow Ramp so new domains warm up gradually from 2 sends/day.',
      'Verify the inbox status badge shows Connected.',
    ],
    proTip:
      'Credentials are encrypted at rest with AES-256-GCM. Use at least 2–3 inboxes to rotate volume safely.',
    kbArticleSlugs: ['email-account-connection-oauth-smtp'],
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
    title: 'Verify DNS & Tracking Domain',
    subtitle: 'Confirm SPF, DKIM, DMARC, and custom CNAME tracking',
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
    subtitle: 'Import a CSV, paste contacts, or discover ICP prospects',
    estimatedMinutes: 2,
    targetTab: 'leads',
    targetGuideAttr: 'email-add-leads',
    secondaryRoute:
      isLeadDiscoveryEnabled()
        ? { label: 'Open Lead Discovery', href: '/dashboard/leads/discover' }
        : undefined,
    instructions: [
      'Open Master Leads CRM (or Lead Discovery) to bring prospects into your workspace.',
      'Upload a CSV, map First Name, Company, and Email columns, or save leads from ICP Waterfall.',
      'Pre-screened Global DNC blocklist contacts are automatically skipped.',
    ],
    proTip:
      'Include {{first_name}} and {{company}} fields so your sequences personalize cleanly without fallback gaps.',
    kbArticleSlugs: ['lead-management-and-discovery'],
    aiPrompt: 'How do I import leads and keep Global DNC blocklist contacts excluded?',
    actionLabel: 'Open Leads CRM',
    isComplete: (status) => status.leads.total > 0 || status.leads.inCampaigns > 0,
  },
  {
    id: 'create-campaign',
    order: 4,
    title: 'Create Campaign & Sequence',
    subtitle: 'Build multi-step copy with Spintax, A/B variants & schedule',
    estimatedMinutes: 2,
    targetTab: 'campaigns',
    targetGuideAttr: 'email-create-campaign',
    instructions: [
      'Click New Campaign and assign your connected sending inbox(es).',
      'Add Step 1 + a 2–3 day follow-up step using {{RANDOM | Hi | Hello}} Spintax and A/B variants.',
      'Set your sending window, IANA timezone, and daily send cap.',
    ],
    proTip:
      'Keep stop_on_reply enabled and use Spintax variations so every outbound email looks naturally written.',
    kbArticleSlugs: ['campaigns-sequences-delays-limits', 'spintax-variables-ab-testing'],
    aiPrompt: 'How do Spintax, A/B variants, and sending windows work in ScalePods campaigns?',
    actionLabel: 'Open Campaigns',
    isComplete: (status) => status.campaigns.withSteps > 0,
  },
  {
    id: 'launch-campaign',
    order: 5,
    title: 'Launch & Monitor Deliverability',
    subtitle: 'Activate sending and track bounces, opens, and unsubscribes',
    estimatedMinutes: 1,
    targetTab: 'campaigns',
    targetGuideAttr: 'email-launch-campaign',
    instructions: [
      'Enroll your leads into the campaign and switch the campaign status to Active.',
      'Monitor Bounce Breakdown (Hard vs. Soft) and Apple MPP-filtered opens in Reports.',
      'RFC 8058 one-click List-Unsubscribe headers protect your domain automatically.',
    ],
    proTip:
      'Set an auto-pause bounce threshold (e.g., 3% after 50 sends) so any bad list stops before hurting sender score.',
    kbArticleSlugs: ['bounce-analytics-and-apple-mpp', 'unsubscribe-rfc8058-and-blocklist'],
    aiPrompt: 'How do bounce protection, Apple MPP filtering, and RFC 8058 unsubscribe work?',
    actionLabel: 'Go to Launch Controls',
    isComplete: (status) =>
      status.campaigns.active > 0 || status.messaging.outboundSent > 0,
  },
  {
    id: 'unibox-ai',
    order: 6,
    title: 'Handle Replies & AI Copilot',
    subtitle: 'Triage prospects in Unibox and configure AI Reply Agent',
    estimatedMinutes: 1,
    targetTab: 'unibox',
    targetGuideAttr: 'email-unibox-ai',
    instructions: [
      'Open Unibox to view unified inbound prospect replies, thread history, and CRM stages.',
      'Configure an AI Reply Agent (Draft Approval or Autopilot with reply delay) under AI Agents Hub.',
      'Enable OOO auto-reply detection so out-of-office messages resume cleanly later.',
    ],
    proTip:
      'Start AI Reply Agent in Draft Approval mode for your first 20 replies before switching to Autopilot.',
    kbArticleSlugs: ['unibox-and-ai-reply-agent', 'subsequences-and-ooo-auto-resume'],
    aiPrompt: 'How do I set up the AI Reply Agent and OOO auto-resume in Unibox?',
    actionLabel: 'Open Unibox',
    manualConfirm: {
      flag: 'uniboxReviewed',
      label: "I've reviewed Unibox & AI Reply settings",
    },
    isComplete: (status) =>
      status.aiAgents.configured > 0 ||
      status.messaging.inboundReplies > 0 ||
      status.manualFlags.uniboxReviewed,
  },
];

export function getEmailGuideStep(stepId: EmailGuideStepId): EmailGuideStep {
  return EMAIL_GUIDE_STEPS.find((s) => s.id === stepId) ?? EMAIL_GUIDE_STEPS[0];
}

export function countCompletedEmailSteps(status: EmailSetupStatus): number {
  return EMAIL_GUIDE_STEPS.filter((s) => s.isComplete(status)).length;
}
