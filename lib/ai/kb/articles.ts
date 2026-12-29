/**
 * Code-Verified ScalePods Help Center Knowledge Base (PR 2)
 *
 * Every UI route, setting key, header name, and feature description in these articles
 * has been verified directly against the live ScalePods repository.
 * Every `app_route` is validated against `getDynamicNavAllowlist('owner')` in automated tests.
 */

import { VOICE_HELP_ARTICLES } from '@/lib/ai/kb/voice-articles';
import { WHATSAPP_HELP_ARTICLES } from '@/lib/ai/kb/whatsapp-articles';

export interface HelpKbArticle {
  slug: string;
  title: string;
  category: string;
  summary: string;
  content_md: string;
  app_route: string;
  tags: string[];
  is_published: boolean;
  source?: 'bundled' | 'database';
  updated_at?: string;
}

export const BUNDLED_HELP_ARTICLES: HelpKbArticle[] = [
  {
    slug: 'email-account-connection-oauth-smtp',
    title: 'Connecting your sending inbox',
    category: 'email_accounts',
    summary:
      'Connect Gmail or Google Workspace with a Google sign-in or an app password, or any other provider with SMTP and IMAP settings.',
    app_route: '/dashboard/email?tab=fleet',
    tags: [
      'email accounts',
      'fleet',
      'google oauth',
      'admin whitelist',
      'app password',
      'smtp',
      'imap',
      'slow ramp',
      'daily_send_limit',
      'min_wait_minutes',
      'signature',
    ],
    is_published: true,
    content_md: `## Pick how you connect

Open **Email Accounts** (\`/dashboard/email?tab=fleet\`) and press **Connect inbox**. There are three tabs.

### Gmail or Google Workspace: Google (easiest)
1. Keep **Google** selected and press Continue with Google.
2. Sign in with the Google account you send from and allow access.
3. The inbox appears in the list as **Connected**.

If Google says **access blocked** or your admin doesn't allow the app, your Google Workspace admin needs to mark ScalePods as trusted. The Connect inbox window shows the ID they need. Or use an app password instead.

### Gmail or Google Workspace: App Password
1. Turn on 2-Step Verification for the Google account.
2. Create an app password at myaccount.google.com/apppasswords. Google shows 16 letters.
3. In ScalePods, open the **App Password** tab and enter your email and those 16 letters.

### Any other provider
Use this for Zoho, Hostinger, Titan, GoDaddy and most others.
1. Open the **Other provider** tab.
2. Under **Pick your provider**, choose yours, or type the SMTP and IMAP server and port from your provider's help page.
3. Enter your email address and password. Some providers need an app password here too.

### Outlook and Microsoft 365
One-click Microsoft sign-in is coming soon. Until then, the **Outlook / 365** preset in the Other provider tab works if your Microsoft admin allows SMTP sign-in for your mailbox.

## After you connect
Press the pencil on the inbox to set the name people see, your signature, a daily limit (around 30 to start) and **Slow Ramp**, which starts a new inbox slowly and builds up over two weeks.

Passwords and sign-ins are stored encrypted.`,
  },
  {
    slug: 'dns-spf-dkim-dmarc-deliverability',
    title: 'Making sure your emails reach the inbox (SPF, DKIM, DMARC)',
    category: 'deliverability',
    summary:
      'Check the three domain records that prove your emails are really from you, and what to do if one is missing.',
    app_route: '/dashboard/email?tab=fleet',
    tags: [
      'dns',
      'spf',
      'dkim',
      'dmarc',
      'mx',
      'cname',
      'tracking domain',
      'esp matching',
      'deliverability',
      'inbox placement',
    ],
    is_published: true,
    content_md: `## Why it matters
Email providers check three records on your domain before they trust your email. Without them, more of your emails land in spam.

- **SPF** lists which servers may send email for your domain.
- **DKIM** adds a signature that proves the email wasn't changed.
- **DMARC** tells providers what to do with email that fails the first two.

## Check your domain
In **Email Accounts** (\`/dashboard/email?tab=fleet\`), press the DNS check on your inbox. Each record shows as found or missing.

Using a personal **@gmail.com** address? Google handles these for you, so there's nothing to add.

## If a record is missing
Add it where you manage your domain (GoDaddy, Namecheap, Cloudflare, Google Domains and so on). Google Workspace users can follow Google's own guides:
- SPF: support.google.com/a/answer/33786
- DKIM: support.google.com/a/answer/174124
- DMARC: support.google.com/a/answer/2466580

Changes can take up to a day to show. Press the DNS check again after that.

## Send safely
- Keep each inbox to around 30 to 50 cold emails a day.
- Turn on **Slow Ramp** for a new inbox or domain.
- Spread volume across two or three inboxes rather than pushing one hard.`,
  },
  {
    slug: 'email-not-received-troubleshooting',
    title: 'Troubleshooting: Email Not Received, Not in Spam, or Campaign Stuck Pending',
    category: 'deliverability',
    summary:
      '11-point pre-send diagnostic and inbox troubleshooting guide when outbound emails do not arrive in Gmail/Outlook or appear stuck pending.',
    app_route: '/dashboard/email?tab=campaigns',
    tags: [
      'email not received',
      'not received',
      'missing email',
      'not in spam',
      'not arriving',
      'campaign not sending',
      'stuck pending',
      'deliverability',
      'gmail',
      'promotions',
    ],
    is_published: true,
    content_md: `## Why an Email Was Not Received (11-Point Dispatch Checklist)

If a prospect or test address did not receive an email (and it is not in Spam/Promotions), check every gate evaluated by the ScalePods dispatch worker:

1. **Campaign Status:** Must be \`active\` (not \`draft\`, \`paused\`, or \`completed\`).
2. **Schedule Window & Timezone:** Current local time in \`campaigns.timezone\` must fall within \`send_days\` and \`send_window_start\`–\`send_window_end\`.
3. **Campaign Date Bounds:** Check \`start_date\` and \`end_date\` in Campaign Settings (evaluated in \`campaigns.timezone\`).
4. **Campaign & Inbox Daily Limits:** Ensure campaign \`daily_limit\`, inbox \`daily_send_limit\`, \`slow_ramp_enabled\` daily ramp cap, and workspace monthly quota have remaining capacity.
5. **Assigned Inbox Health:** In **Email Accounts** (\`/dashboard/email?tab=fleet\`), confirm assigned inboxes have \`is_active = true\` and \`connection_status = 'connected'\` (not \`needs_reconnect\`).
6. **Bounce Guard Auto-Pause:** Check if \`pause_reason\` triggered from high bounce rates in Campaign Settings -> Deliverability & Safeguards.
7. **Lead Eligibility & Global Blocklist:** Verify the lead is \`pending\` (not \`unsubscribed\`, \`bounced\`, or matching an email/domain in **Global Blocklist**).
8. **DNS & Recipient Rejection:** Verify SPF, DKIM, and DMARC in **Email Accounts -> Check DNS**, and inspect **Campaign Analytics -> Bounce & Deliverability Breakdown** for silent \`5.7.x\` policy rejections or invalid-recipient bounces.`,
  },
  {
    slug: 'campaigns-sequences-delays-limits',
    title: 'Campaigns, Sequence Delays, Daily Limits & Start/End Dates',
    category: 'campaigns',
    summary:
      'Configure multi-step outbound sequences, relative/window/exact step timing, campaign daily_limit caps, start_date/end_date bounds, and send jitter.',
    app_route: '/dashboard/email?tab=campaigns',
    tags: [
      'campaigns',
      'sequences',
      'delays',
      'daily_limit',
      'start_date',
      'end_date',
      'timezone',
      'schedule',
      'jitter',
      'text_only_first_touch',
    ],
    is_published: true,
    content_md: `## Campaign Sequence Editor

Open **Campaigns** (\`/dashboard/email?tab=campaigns\`), select a campaign, and use the **Editor** tab to manage steps:
- **Step Delays & Timing Modes:**
  - \`relative\`: Wait N days / hours / minutes after the previous step.
  - \`window\`: Restrict a step to specific \`allowed_days\` and \`window_start\`–\`window_end\` (must overlap cleanly with the campaign window).
  - \`exact\`: Hold Step 1 until a future \`exact_send_at\` timestamp.
- **Text-Only First Touch:** Toggle \`text_only_first_touch\` in Settings or \`text_only\` per step to send plain-text emails without HTML wrappers.

## Campaign Settings, Caps & Schedule Bounds

Under **Campaigns -> Settings**:
- **Campaign Daily Limit (\`daily_limit\`):** Caps total sends per local calendar day across all assigned inboxes.
- **Active Date Bounds (\`start_date\` / \`end_date\`):** Evaluated in \`campaigns.timezone\` so the worker never sends before \`start_date\` or after \`end_date\`.
- **Inter-Email Delay:** Configure \`min_delay_seconds\` + \`max_delay_jitter_seconds\` to stagger dispatch timing naturally.`,
  },
  {
    slug: 'spintax-variables-ab-testing',
    title: 'Spintax, Official Template Variables, Fallbacks & A/B Variants',
    category: 'campaigns',
    summary:
      'Personalize sequences with {{first_name}}, {{company}}, custom CSV variables, fallback syntax, {Hi|Hey} Spintax, and multi-variant A/B testing.',
    app_route: '/dashboard/email?tab=campaigns',
    tags: [
      'spintax',
      'variables',
      'merge tags',
      'fallback',
      'ab testing',
      'variants',
      'custom_variables',
      'signature',
    ],
    is_published: true,
    content_md: `## Official Lead & Sender Variables

Use official ScalePods variables in subjects and bodies inside **Campaigns -> Editor** (\`/dashboard/email?tab=campaigns\`):
- **Lead Variables:** \`{{first_name}}\`, \`{{last_name}}\`, \`{{company}}\`, \`{{job_title}}\`, \`{{email}}\`, plus any custom CSV columns stored in \`leads.custom_variables\` (for example \`{{icebreaker}}\`).
- **Sender Variables:** \`{{signature}}\`, \`{{sender_name}}\`, \`{{sender_first_name}}\`. ScalePods resolves variables dynamically from the actual inbox selected by multi-inbox rotation.
- **Fallback Syntax:** Write \`{{first_name | "there"}}\` or \`{{company | "your team"}}\`. ScalePods resolves variable fallbacks before evaluating Spintax so pipes never collide.

## Spintax & A/B Variants

- **Spintax:** Wrap variations in braces like \`{Hi|Hey|Hello} {{first_name | "there"}}\`.
- **A/B Testing:** Add multiple weighted variants (\`Variant A\`, \`Variant B\`) on any step inside the **Editor** tab to split outreach and track per-variant performance.`,
  },
  {
    slug: 'subsequences-and-ooo-auto-resume',
    title: 'Subsequences, Click Triggers & Out-of-Office (OOO) Auto-Resume',
    category: 'campaigns',
    summary:
      'Automate follow-ups with CRM-status, reply-keyword, link-click, and OOO auto-resume subsequences, plus RFC auto-reply detection.',
    app_route: '/dashboard/email?tab=campaigns',
    tags: [
      'subsequences',
      'ooo',
      'out of office',
      'auto reply',
      'stop_on_auto_reply',
      'click trigger',
      'keyword trigger',
      'crm_status',
    ],
    is_published: true,
    content_md: `## Reply & Engagement Subsequences

Inside any campaign, open the **Subsequences** tab (\`/dashboard/email?tab=campaigns\`) to create conditional follow-ups separate from your main cold sequence:
- **CRM Status Change (\`crm_status\`):** Enroll leads automatically when status switches (e.g. \`interested\`, \`meeting_booked\`).
- **Reply Keyword Match (\`keyword\`):** Match semicolon-separated trigger phrases inside inbound replies.
- **Out-of-Office Auto-Resume (\`ooo_resume\`):** Automatically re-schedule OOO prospects after your configured delay.
- **Click Triggers:** Enroll prospects into targeted follow-ups when tracked campaign links are clicked.

## \`stop_on_auto_reply\` & RFC Header Detection

ScalePods inspects \`Auto-Submitted\`, \`X-Autoreply\`, \`Precedence: bulk|auto_reply|junk\`, \`X-Auto-Response-Suppress\`, and OOO body patterns before applying \`stop_on_reply\`. When \`stop_on_auto_reply\` is disabled, OOO replies will not prematurely stop your cold sequence.`,
  },
  {
    slug: 'unsubscribe-rfc8058-and-blocklist',
    title: 'One-Click Unsubscribe (RFC 8058), Global Blocklist & Auto-Suppression',
    category: 'compliance',
    summary:
      'Comply with Gmail/Yahoo sender mandates using signed RFC 8058 List-Unsubscribe headers, Global DNC Blocklist enforcement, and company-wide reply suppression.',
    app_route: '/dashboard/email?tab=settings&section=blocklist',
    tags: [
      'unsubscribe',
      'opt out',
      'rfc 8058',
      'list-unsubscribe',
      'list-unsubscribe-post',
      'dnc',
      'blocklist',
      'suppression',
      'stop_company_on_reply',
    ],
    is_published: true,
    content_md: `## RFC 8058 One-Click Unsubscribe

When \`insert_unsubscribe_header\` is enabled in Campaign Settings, ScalePods attaches HMAC-signed \`List-Unsubscribe\` and \`List-Unsubscribe-Post: List-Unsubscribe=One-Click\` headers to outbound messages. When a prospect clicks unsubscribe:
- The lead is marked \`unsubscribed\` immediately so follow-up steps are halted.
- Their address is inserted into the workspace **Blocklist** (Settings > Blocklist) automatically.

## Global DNC Blocklist & Company Suppression

Manage blocked emails and domains anytime under **Settings -> Global Blocklist** (\`/dashboard/email?tab=settings&section=blocklist\`):
- **Import Pre-Screening:** Bulk lead imports automatically skip emails and domains on the Global Blocklist.
- **Future Auto-Suppression Rules:** Configure \`auto_suppress_crm_statuses\`, \`auto_blocklist_on_suppress\`, and \`stop_company_on_reply\` (which excludes shared free webmail domains like Gmail/Yahoo) inside Campaign Settings.`,
  },
  {
    slug: 'bounce-analytics-and-apple-mpp',
    title: 'Bounces, auto-pause and open rates',
    category: 'deliverability',
    summary:
      'What hard and soft bounces mean, how a campaign pauses itself when too many emails bounce, and why open rates can look higher than they are.',
    app_route: '/dashboard/email?tab=reports',
    tags: [
      'bounce',
      'hard bounce',
      'soft bounce',
      'invalid_recipient',
      'mailbox_disabled',
      'policy_blocked',
      'auto pause',
      'apple mpp',
      'open rate',
      'analytics',
    ],
    is_published: true,
    content_md: `## Bounces
A **hard bounce** means the address doesn't exist or can't receive email. A **soft bounce** is temporary, like a full mailbox. Open a campaign's **Analytics** tab or **Reports** (\`/dashboard/email?tab=reports\`) to see both.

## Auto-pause
If too many emails in a campaign bounce, it pauses itself to protect your inbox. The limit is 5% unless you change it in the campaign's **Settings**. Fix the list (verify it in **Leads**) before starting again.

## Open rates
Apple Mail and some security scanners open emails automatically. ScalePods filters those out where it can, but treat opens as a rough guide. Replies are the number that matters.`,
  },
  {
    slug: 'unibox-and-ai-reply-agent',
    title: '4-Pane Unibox, Sales CRM Pipeline & AI Reply Agent Modes',
    category: 'unibox_ai',
    summary:
      'Manage prospect threads in Unibox, assign team owners, write internal notes, move deals in Sales CRM, and configure AI Reply Agents with reply_delay_minutes.',
    app_route: '/dashboard/email?tab=unibox',
    tags: [
      'unibox',
      'inbox',
      'reply agent',
      'autopilot',
      'review mode',
      'reply_delay_minutes',
      'crm',
      'internal notes',
      'assignment',
    ],
    is_published: true,
    content_md: `## 4-Pane Unibox & Sales CRM

- Open **Unibox** (\`/dashboard/email?tab=unibox\`) to read sanitized prospect threads, assign conversations to team members, update CRM stages, and log private **Internal Team Notes** (never sent externally).
- Open **Sales CRM** (\`/dashboard/crm\`) to manage deals from email and WhatsApp across pipeline stages.

## AI Reply Agents (\`/dashboard/email?tab=agents\`)

Configure workspace AI Reply Agents under **AI Agents** (\`/dashboard/email?tab=agents\`) or Copilot preferences under **AI Copilot** in the Workspace menu (\`/dashboard/copilot\`):
- **Modes:** \`review\` (creates drafts for human approval) or \`autopilot\`.
- **Natural Reply Delay (\`reply_delay_minutes\`):** When \`reply_delay_minutes > 0\`, autopilot saves scheduled drafts with \`scheduled_send_at\` and dispatches them asynchronously on \`cron/tick\` after re-checking DNC and manual replies.
- **Safety Gates:** \`skip_ooo\`, \`skip_auto_replies\`, \`skip_not_interested\`, \`max_auto_replies_per_lead\`, and prompt-injection delimiters.

## Set up a reply agent

1. Connect an inbox under **Email Accounts**.
2. Under **AI Agents**, press **Create Reply Agent** and add your prices, services and common questions under **Knowledge Base**.
3. Use **Test your agent** to hold a conversation as a customer. Nothing is sent.
4. Press **Activate**. Start with Review in Unibox.
5. To test with real email, start a campaign with one lead (another address of yours) and reply to the email you get.

## Why the agent didn't answer an email

By default a reply agent answers only people you emailed through a campaign, so an email written to your inbox from a new address is left alone. It also stays quiet for out-of-office and automatic mail, a "not interested", an opt-out, and a message that only closes the conversation, like "thanks".`,
  },
  {
    slug: 'lead-management-and-discovery',
    title: 'Workspace Leads CRM, CSV Imports & ICP Lead Discovery Separation',
    category: 'lead_discovery',
    summary:
      'Import and score workspace leads cleanly with custom CSV columns, Global DNC screening, and separate external Lead Discovery provider credits.',
    app_route: '/dashboard/leads',
    tags: [
      'leads',
      'csv import',
      'custom variables',
      'lead lists',
      'lead discovery',
      'apollo',
      'hunter',
      'pdl',
      'dnc screening',
    ],
    is_published: true,
    content_md: `## Workspace Leads & CSV Imports

- View all cross-channel leads at **Leads** (\`/dashboard/leads\`) or email CRM leads at **Email -> Leads** (\`/dashboard/email?tab=leads\`).
- When importing CSVs or sheets into campaigns, map extra columns to **Custom Variables** so \`{{icebreaker}}\` or custom fields render automatically per lead.
- Global DNC Blocklist pre-screening runs automatically before campaign enrollment.

## Lead Discovery Credits vs AI Credits

When Lead Discovery Waterfall is enabled in your workspace (\`NEXT_PUBLIC_ENABLE_LEAD_WATERFALL=true\`), external provider reveals (Apollo, Hunter, People Data Labs) remain strictly separate from **ScalePods AI Credits**. The AI Copilot will never trigger paid external provider reveals automatically without your explicit confirmation.`,
  },
  ...VOICE_HELP_ARTICLES,
  ...WHATSAPP_HELP_ARTICLES,
  {
    slug: 'ai-credits-audit-logs-and-security',
    title: 'ScalePods AI Credits, Free Chat Tier, Billing & Security Audit Logs',
    category: 'credits_billing',
    summary:
      'Understand Free Chat (60/day) vs Metered Workspace AI Credits, plan monthly allowances, TOTP 2FA, webhooks, and Workspace Audit Logs.',
    app_route: '/dashboard/billing',
    tags: [
      'ai credits',
      'free chat',
      'metered agent',
      'billing',
      'plans',
      'starter',
      'growth',
      'scale',
      'audit logs',
      '2fa',
      'security',
      'webhooks',
    ],
    is_published: true,
    content_md: `## Two-Tier ScalePods AI Architecture

1. **Free Chat Tier (60 turns/day):** Product questions, setup guides (using verified Help Center articles), and safe in-app navigation links cost **0 AI Credits** using fast \`gpt-6-luna\` routing.
2. **Metered Agent Tier:** Live workspace diagnostics, campaign creation/audits, copy generation, and image/file inspection reserve up to 5.0 credits up front and settle exact usage (\`3x\` provider cost + tool weight, capped at 15.0 credits/turn). Failed or aborted turns release unused reservations cleanly.

## Plan Allowances & Billing

Manage plans and view AI credit balances at **Billing** (\`/dashboard/billing\`):
- **Starter / Free:** 100 AI Credits / month
- **Growth / Pro:** 500 AI Credits / month
- **Scale / Enterprise:** 2,000 AI Credits / month

## Security, Webhooks & Audit Logs

- Review workspace events and export CSVs under **Email Settings -> Activity** (\`/dashboard/email?tab=settings&section=activity\`).
- Manage webhooks under **Settings -> Webhooks** (\`/dashboard/email?tab=settings&section=webhooks\`) and enable **TOTP 2FA** via the **Security** modal.`,
  },
];
