/**
 * Code-Verified ScalePods Help Center Knowledge Base (PR 2)
 *
 * Every UI route, setting key, header name, and feature description in these articles
 * has been verified directly against the live ScalePods repository.
 * Every `app_route` is validated against `getDynamicNavAllowlist('owner')` in automated tests.
 */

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
    title: 'Connecting Email Accounts (Google OAuth, App Passwords & Custom SMTP/IMAP)',
    category: 'email_accounts',
    summary:
      'Connect Google Workspace via OAuth 2.0 Admin Console whitelisting, 16-character App Passwords, or Custom SMTP/IMAP with AES-256-GCM credential encryption and Slow Ramp.',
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
    content_md: `## Connecting a Sending Inbox

Open **Email Accounts** (\`/dashboard/email?tab=fleet\`) and choose one of three connection methods:

1. **Google Workspace OAuth 2.0 (Recommended for teams):**
   - If Google shows \`admin_policy_enforced\` or access blocked, ask your Google Workspace Super Admin to open \`admin.google.com\` -> **Security** -> **Access and data control** -> **API controls** -> **Manage Third-Party App Access**, paste the ScalePods GCP OAuth Client ID shown in the Connect modal, and set access to **Trusted**.
2. **Google App Password:**
   - Personal \`@gmail.com\` or Workspace accounts with 2-Step Verification enabled can connect using a 16-character App Password (\`smtp.gmail.com:465\` and \`imap.gmail.com:993\`).
3. **Custom SMTP / IMAP:**
   - Enter SMTP and IMAP hosts/ports directly. Passwords and OAuth tokens are encrypted at rest with **AES-256-GCM** using per-record 12-byte IVs and authentication tags.

## Per-Inbox Settings & Warmup Controls

Click any inbox row in **Email Accounts** to open the **Account Details** drawer:
- **Daily Send Limit** (\`daily_send_limit\`) & **Min Wait Minutes** (\`min_wait_minutes\`)
- **Slow Ramp** (\`slow_ramp_enabled\`): Starts at 2 sends/day and scales gradually over 14 days
- **Reply-To Address**, sender First/Last Name, and HTML \`{{signature}}\``,
  },
  {
    slug: 'dns-spf-dkim-dmarc-deliverability',
    title: 'SPF, DKIM, DMARC Health & Custom CNAME Tracking Domains',
    category: 'deliverability',
    summary:
      'Verify SPF, multi-selector DKIM, and DMARC records, configure Custom CNAME Tracking Domains (track.scalepods.tech), and enable ESP Matching.',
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
    content_md: `## Live DNS Verification (SPF, DKIM & DMARC)

In **Email Accounts** (\`/dashboard/email?tab=fleet\`), click **Check DNS** on any connected inbox to inspect live DNS records:
- **SPF:** Verifies a valid \`v=spf1\` TXT record authorizes your sending server.
- **DKIM:** Checks \`v=DKIM1\` TXT keys across custom selectors as well as standard \`google\`, \`selector1\`, \`selector2\`, and \`default\`.
- **DMARC:** Inspects \`_dmarc.<domain>\` for a valid \`v=DMARC1\` policy.

## Custom CNAME Tracking Domains

Point a branded subdomain (e.g. \`track.yourdomain.com\`) to \`track.scalepods.tech\` in your DNS registrar, verify it inside the **Custom Tracking Domains (CNAME)** section in **Email Accounts**, and assign it inside each inbox's **Account Details** drawer so open pixels and click links never share a generic tracking domain.

## ESP Matching

Enable \`enable_esp_matching\` inside Campaign Settings to prefer matching Google-to-Google and Microsoft-to-Microsoft sending pairs based on recipient MX lookups.`,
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
- Their address is inserted into the workspace **Global Blocklist (DNC)** automatically.

## Global DNC Blocklist & Company Suppression

Manage blocked emails and domains anytime under **Settings -> Global Blocklist** (\`/dashboard/email?tab=settings&section=blocklist\`):
- **Import Pre-Screening:** Bulk lead imports automatically skip emails and domains on the Global Blocklist.
- **Future Auto-Suppression Rules:** Configure \`auto_suppress_crm_statuses\`, \`auto_blocklist_on_suppress\`, and \`stop_company_on_reply\` (which excludes shared free webmail domains like Gmail/Yahoo) inside Campaign Settings.`,
  },
  {
    slug: 'bounce-analytics-and-apple-mpp',
    title: 'Bounce Breakdown, Auto-Pause Bounce Guard & Apple MPP Filtering',
    category: 'deliverability',
    summary:
      'Inspect Hard vs Soft bounces by SMTP failure category, configure Auto-Pause Bounce Guard thresholds, and view bot/Apple MPP-filtered open analytics.',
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
    content_md: `## Bounce Categorization & Analytics

Open **Campaigns -> Analytics** or **Reports** (\`/dashboard/email?tab=reports\`) to inspect deliverability metrics:
- **Hard vs. Soft vs. Unknown Bounces:** Both immediate SMTP rejections and async IMAP DSN/NDR bounces are classified into structured reasons:
  - \`5.1.1\` / \`5.1.3\` -> \`invalid_recipient\` (hard)
  - \`5.2.1\` / \`5.2.2\` -> \`mailbox_disabled\` (hard/soft)
  - \`5.7.*\` / \`4.7.*\` -> \`policy_blocked\`
  - \`5.1.2\` / \`5.4.4\` -> \`bad_domain\` (hard)
  - \`5.4.3\` / \`4.4.*\` -> \`routing_error\`

## Auto-Pause Bounce Guard

In Campaign Settings -> **Deliverability & Safeguards**, configure \`bounce_rate_threshold\` (%) and \`min_sends_before_bounce_check\`. When bounced sends cross your threshold after minimum volume is reached, the worker auto-pauses the campaign cleanly.

## Bot & Apple MPP Open Filtering

\`tracking-guard.ts\` tags security scanners, link prefetchers (< 5s hits), and Apple Mail Privacy Protection proxy fetches (\`apple_mpp_proxy\`) so analytics separate human opens from automated proxy hits.`,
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
- Open **Sales CRM** (\`/dashboard/email?tab=crm\`) to manage deals across pipeline stages.

## AI Reply Agents (\`/dashboard/email?tab=agents\`)

Configure workspace AI Reply Agents under **AI Agents** (\`/dashboard/email?tab=agents\`) or Copilot preferences under **AI Copilot** (\`/dashboard/email?tab=ai-settings\`):
- **Modes:** \`review\` (creates drafts for human approval) or \`autopilot\`.
- **Natural Reply Delay (\`reply_delay_minutes\`):** When \`reply_delay_minutes > 0\`, autopilot saves scheduled drafts with \`scheduled_send_at\` and dispatches them asynchronously on \`cron/tick\` after re-checking DNC and manual replies.
- **Safety Gates:** \`skip_ooo\`, \`skip_auto_replies\`, \`skip_not_interested\`, \`max_auto_replies_per_lead\`, and prompt-injection delimiters.`,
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
  {
    slug: 'voice-agents-vapi-setup-guide',
    title: 'Setting Up Voice AI Agents (Vapi & Twilio Credentials Guide)',
    category: 'voice_agents',
    summary:
      'Connect your workspace Vapi Voice AI key and Twilio Telephony credentials encrypted at rest so your team can run Voice AI campaigns and call logs.',
    app_route: '/dashboard/credentials',
    tags: [
      'vapi',
      'voice',
      'voice agents',
      'twilio',
      'phone call',
      'telephony',
      'credentials',
      'setup',
      'api key',
    ],
    is_published: true,
    content_md: `## Connecting Vapi & Twilio in Workspace Credentials

To set up Voice AI calling in ScalePods:

1. Open **Credentials** (\`/dashboard/credentials\`) from the left **Workspace** sidebar.
2. Connect your **Vapi** (Voice AI) API key and **Twilio** (Telephony) credentials. Keys are stored encrypted per workspace and only masked summaries appear in the UI.
3. Once connected, use the **Voice** section in the left sidebar (Agent Studio / Setup, Campaigns, Call Logs, and Analytics) to configure your voice assistant, attach phone numbers, and enroll leads.

## Voice & Email Channel Separation

Voice AI and Email Outreach share workspace billing, credentials, and leads while maintaining separate campaign engines and dispatch workers.`,
  },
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
