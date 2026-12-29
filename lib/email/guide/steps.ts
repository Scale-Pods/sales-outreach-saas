import type {
  EmailGuidePath,
  EmailGuideResourceLink,
  EmailGuideStepId,
  EmailGuideTask,
  EmailSetupManualFlags,
  EmailSetupStatus,
} from './types';
import { isLeadDiscoveryEnabled } from '@/lib/lead-gen/feature-flag';
import { creditsPerUnit } from '@/lib/credits/pricing';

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
  /** One plain sentence: why this step matters. */
  subtitle: string;
  estimatedMinutes: number;
  targetTab: EmailAppTab;
  targetGuideAttr: string;
  /** What to do, in order. Steps with `paths` show the chosen path's tasks instead. */
  tasks: EmailGuideTask[];
  /** Mutually exclusive ways to do the step (e.g. Gmail vs other provider). */
  paths?: EmailGuidePath[];
  resourceLinks?: EmailGuideResourceLink[];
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

function formatCredits(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

/** Verification price shown in the guide always follows the live credit table. */
export const VERIFY_CREDITS_LABEL = formatCredits(creditsPerUnit('reoon_verify'));

const GOOGLE_LINKS: EmailGuideResourceLink[] = [
  {
    label: 'Turn on 2-Step Verification (needed for app passwords)',
    href: 'https://myaccount.google.com/signinoptions/twosv',
    external: true,
  },
  {
    label: 'Create a Google app password',
    href: 'https://myaccount.google.com/apppasswords',
    external: true,
  },
  {
    label: 'For Workspace admins: let users connect apps',
    href: 'https://support.google.com/a/answer/7281227',
    external: true,
  },
];

export const EMAIL_GUIDE_STEPS: EmailGuideStep[] = [
  {
    id: 'connect-inbox',
    order: 1,
    title: "Connect the inbox you'll send from",
    subtitle: 'Your emails go out from your own mailbox, so replies come straight back to you.',
    estimatedMinutes: 2,
    targetTab: 'fleet',
    targetGuideAttr: 'email-connect-inbox',
    tasks: [],
    paths: [
      {
        id: 'google',
        label: 'Gmail or Google Workspace',
        hint: 'Most people use this',
        badge: 'Most common',
        tasks: [
          { text: 'In Email Accounts, press Connect inbox.', target: 'email-connect-inbox' },
          { text: 'Keep Google selected and sign in with the Google account you send from.' },
          {
            text: 'If Google says your admin blocks the app, send your Workspace admin the link below, or use the App Password tab instead.',
          },
          { text: 'The inbox shows Connected in the list when it worked.' },
        ],
        links: GOOGLE_LINKS,
      },
      {
        id: 'other',
        label: 'Another provider',
        hint: 'Zoho, Hostinger, Titan, GoDaddy and others (SMTP / IMAP)',
        tasks: [
          { text: 'In Email Accounts, press Connect inbox.', target: 'email-connect-inbox' },
          { text: 'Open the Other provider tab and pick your provider.' },
          {
            text: "Not listed? Copy the SMTP and IMAP server and port from your provider's help page.",
          },
          { text: 'Enter your email address and password, then press Connect.' },
        ],
      },
      {
        id: 'microsoft',
        label: 'Outlook or Microsoft 365',
        hint: 'One-click sign-in is coming soon',
        comingSoon: true,
        tasks: [
          { text: 'In Email Accounts, press Connect inbox.', target: 'email-connect-inbox' },
          {
            text: 'Open the Other provider tab and pick Outlook / 365. This works only if your Microsoft admin allows SMTP sign-in.',
          },
          { text: 'If it fails, ask your admin to turn on SMTP AUTH for your mailbox, or wait for one-click sign-in.' },
        ],
        links: [
          {
            label: 'Microsoft: turn on SMTP AUTH for a mailbox',
            href: 'https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission',
            external: true,
          },
        ],
      },
    ],
    proTip: 'Passwords and sign-ins are stored encrypted. Two or three inboxes let you send more while keeping each one safe.',
    kbArticleSlugs: ['email-account-connection-oauth-smtp'],
    resourceLinks: [{ label: 'Open Email Accounts', href: '/dashboard/email?tab=fleet' }],
    aiPrompt: 'Help me connect my email inbox to ScalePods. Ask which provider I use first.',
    actionLabel: 'Connect inbox',
    isComplete: (status) => status.inboxes.active > 0,
    needsAttention: (status) =>
      status.inboxes.needsAttention > 0
        ? `${status.inboxes.needsAttention} inbox${status.inboxes.needsAttention === 1 ? '' : 'es'} need reconnecting`
        : null,
  },
  {
    id: 'dns-deliverability',
    order: 2,
    title: 'Get your inbox ready to send',
    subtitle: 'A few checks so your emails land in the inbox, not in spam.',
    estimatedMinutes: 3,
    targetTab: 'fleet',
    targetGuideAttr: 'email-dns-check',
    tasks: [
      {
        text: 'Press the DNS check on your inbox. It looks for the SPF, DKIM and DMARC records that prove the email is really from you.',
        target: 'email-dns-check',
      },
      {
        text: "If one is missing, add it where you bought your domain. Google's guides below show the exact record.",
      },
      {
        text: 'Press the pencil on the inbox to open its details. Set the name people see and your signature, keep the daily limit around 30, and turn on Slow Ramp for a new inbox.',
        target: 'email-inbox-identity',
      },
    ],
    proTip: 'Using a personal @gmail.com address? Google already handles these records, so you can tick the box below.',
    kbArticleSlugs: ['dns-spf-dkim-dmarc-deliverability'],
    resourceLinks: [
      { label: 'Google: set up SPF', href: 'https://support.google.com/a/answer/33786', external: true },
      { label: 'Google: set up DKIM', href: 'https://support.google.com/a/answer/174124', external: true },
      { label: 'Google: set up DMARC', href: 'https://support.google.com/a/answer/2466580', external: true },
      { label: 'Check any domain (MXToolbox)', href: 'https://mxtoolbox.com/SuperTool.aspx', external: true },
    ],
    aiPrompt: 'Explain SPF, DKIM and DMARC simply, and tell me which records my domain needs.',
    actionLabel: 'Run the DNS check',
    manualConfirm: {
      flag: 'dnsVerified',
      label: 'My domain records are set, or I send from @gmail.com',
    },
    isComplete: (status) => status.inboxes.dnsHealthyCount > 0 || status.manualFlags.dnsVerified,
  },
  {
    id: 'add-leads',
    order: 3,
    title: "Add the people you'll email",
    subtitle: 'Bring in a list, then remove bad addresses before anything is sent.',
    estimatedMinutes: 3,
    targetTab: 'leads',
    targetGuideAttr: 'email-add-leads',
    tasks: [
      {
        text: 'In Leads, press Add Leads to upload a CSV or Excel file, paste contacts, or link a Google Sheet.',
        target: 'email-add-leads',
      },
      { text: 'Match your columns to Email, First name and Company, so {{first_name}} fills in later.' },
      {
        text: `Select the new leads and press Verify Selected. It costs ${VERIFY_CREDITS_LABEL} credits per email, and emails checked in the last 30 days are free.`,
        target: 'email-verify-leads',
      },
      ...(isLeadDiscoveryEnabled()
        ? [{ text: 'No list yet? Lead Discovery finds people by job title, industry and location.' }]
        : []),
    ],
    proTip: 'Emails that bounce hurt your domain. Verifying first is the cheapest way to protect it.',
    kbArticleSlugs: ['lead-management-and-discovery'],
    resourceLinks: [
      { label: 'Open Leads', href: '/dashboard/email?tab=leads' },
      ...(isLeadDiscoveryEnabled()
        ? [{ label: 'Open Lead Discovery', href: '/dashboard/leads/discover' }]
        : []),
      { label: 'Open blocklist', href: '/dashboard/email?tab=blocklist' },
    ],
    aiPrompt: 'How should I format a CSV of leads for ScalePods, and which columns matter?',
    actionLabel: 'Add leads',
    isComplete: (status) => status.leads.total > 0 || status.leads.inCampaigns > 0,
  },
  {
    id: 'create-campaign',
    order: 4,
    title: 'Write your first campaign',
    subtitle: 'One email plus a follow-up or two, sent from your inbox on a schedule.',
    estimatedMinutes: 5,
    targetTab: 'campaigns',
    targetGuideAttr: 'email-create-campaign',
    tasks: [
      { text: 'In Campaigns, press Create Campaign and give it a name.', target: 'email-create-campaign' },
      {
        text: 'On the Sequence tab, write your first email, then press Add step for a follow-up 2 to 3 days later.',
        target: 'email-campaign-sequence',
        subTab: 'editor',
      },
      {
        text: 'Use {{first_name}} to personalise, and add the unsubscribe link from the editor toolbar.',
        subTab: 'editor',
      },
      { text: 'Press Preview to check how it looks and send yourself a test.', subTab: 'editor' },
      {
        text: 'On the Settings tab, choose which inbox(es) send this campaign.',
        target: 'email-campaign-inboxes',
        subTab: 'settings',
      },
      {
        text: 'Still on Settings, pick sending days, hours, time zone and a daily limit.',
        target: 'email-campaign-schedule',
        subTab: 'settings',
      },
    ],
    proTip: 'Short, plain emails get more replies. Ask one easy question and leave out images and links in the first email.',
    kbArticleSlugs: ['campaigns-sequences-delays-limits', 'spintax-variables-ab-testing'],
    resourceLinks: [{ label: 'Open Campaigns', href: '/dashboard/email?tab=campaigns' }],
    aiPrompt: 'Help me write a short first cold email and one follow-up for my offer.',
    actionLabel: 'Open Campaigns',
    isComplete: (status) => status.inboxes.active > 0 && status.campaigns.withInboxes > 0,
    needsAttention: (status) =>
      status.campaigns.withSteps > 0 && status.campaigns.withInboxes === 0
        ? 'Your campaign has no sending inbox yet. Choose one on its Settings tab.'
        : null,
  },
  {
    id: 'launch-campaign',
    order: 5,
    title: 'Add leads and start sending',
    subtitle: 'Your campaign sends only inside the days and hours you chose.',
    estimatedMinutes: 1,
    targetTab: 'campaigns',
    targetGuideAttr: 'email-launch-campaign',
    tasks: [
      { text: "On the campaign's Leads tab, add the leads or list you want to email.", subTab: 'leads' },
      { text: 'Press Start campaign.', target: 'email-launch-campaign' },
      {
        text: 'Check the Analytics tab over the next days. If too many emails bounce (5% unless you change it in Settings), the campaign pauses itself.',
        subTab: 'analytics',
      },
    ],
    proTip: 'Every email carries a one-click unsubscribe, and people who unsubscribe are never emailed again.',
    kbArticleSlugs: ['bounce-analytics-and-apple-mpp', 'unsubscribe-rfc8058-and-blocklist'],
    resourceLinks: [{ label: 'Open Reports', href: '/dashboard/email?tab=reports' }],
    aiPrompt: 'What should I watch in the first week after starting a campaign?',
    actionLabel: 'Start campaign',
    isComplete: (status) => status.campaigns.active > 0 || status.messaging.outboundSent > 0,
  },
  {
    id: 'unibox-ai',
    order: 6,
    title: 'Answer replies in Unibox',
    subtitle: 'Replies from all your inboxes arrive in one place, and AI can draft answers.',
    estimatedMinutes: 2,
    targetTab: 'unibox',
    targetGuideAttr: 'email-unibox-ai',
    tasks: [
      {
        text: 'Open a reply in Unibox and set its status, like Interested or Meeting booked.',
        target: 'email-unibox-ai',
      },
      {
        text: 'In AI agents, create a reply agent and add your prices and common questions to its Knowledge Base.',
      },
      {
        text: 'Try it in Test your agent, then press Activate. Start with Review in Unibox, so AI drafts and you press send.',
      },
      { text: 'Out-of-office replies are spotted for you, and those leads carry on later.' },
    ],
    proTip: 'Answer interested replies within an hour if you can. Fast answers book far more meetings.',
    kbArticleSlugs: ['unibox-and-ai-reply-agent', 'subsequences-and-ooo-auto-resume'],
    resourceLinks: [
      { label: 'Open Unibox', href: '/dashboard/email?tab=unibox' },
      { label: 'Open AI agents', href: '/dashboard/email?tab=agents' },
    ],
    aiPrompt: 'How does the AI reply agent work, and when should I let it send on its own?',
    actionLabel: 'Open Unibox',
    manualConfirm: {
      flag: 'uniboxReviewed',
      label: "I've looked at Unibox and AI agents",
    },
    isComplete: (status) =>
      (status.campaigns.active > 0 || status.messaging.outboundSent > 0) &&
      (status.messaging.inboundReplies > 0 || status.manualFlags.uniboxReviewed),
  },
];

/** Tasks to show for a step, using the chosen path when the step has paths. */
export function getStepTasks(step: EmailGuideStep, pathId?: string | null): EmailGuideTask[] {
  if (!step.paths || step.paths.length === 0) return step.tasks;
  const path = step.paths.find((p) => p.id === pathId) ?? step.paths[0];
  return path.tasks;
}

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
