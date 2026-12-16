/**
 * Plain-language explanations for numbers and settings in the email app,
 * written for sales people rather than engineers. Shown on hover (InfoTooltip)
 * and reusable by the AI copilot / help pages so the wording stays consistent.
 *
 * Keep each entry to one or two short sentences, and keep the formulas in
 * line with app/api/email/reports/outreach/route.ts.
 */
export const EMAIL_HELP = {
  sequenceStarted:
    'How many people got at least one email from a campaign in this period. The rates below are worked out against this number.',
  sent: 'How many people this campaign has emailed so far (each person counted once, however many follow-ups they got).',
  replyRate:
    'Out of the people you emailed, the share who wrote back at all, including "no thanks" and out-of-office replies.',
  openRate:
    'Out of the people you emailed, the share who opened at least once. Treat it as a rough guide: some email apps (like Apple Mail) open emails automatically, and others block tracking.',
  clickRate:
    'Out of the people you emailed, the share who clicked a link in your email. Only counts links when click tracking is on.',
  positiveReplyRate:
    'Out of the people who replied, the share marked as Interested, Meeting booked, Meeting done or Won.',
  opportunities:
    'People whose reply turned into a real lead: marked Interested, Meeting booked or Meeting done, but not yet won.',
  conversions: 'People marked as Won (a closed deal) in this period.',
  won: 'Leads from this campaign marked as Won (a closed deal).',
  deltaVsPrevious:
    'Change compared with the same-length period just before the dates you picked.',
  mailboxProvider: 'Who hosts this mailbox, for example Google or Microsoft.',
  mailboxEsp:
    'The email service that actually sends for this mailbox. Sending Gmail users from Google, and Outlook users from Microsoft, tends to land better.',
  dnsHealth:
    'Whether your domain has the SPF, DKIM and DMARC records that prove your emails are really from you. Missing records send emails to spam.',
  dkimSelector:
    'The name of the DKIM record on your domain that signs this mailbox\'s emails. You only need it when checking your DNS settings.',
  trackingDomain:
    'Your own web address used for open and click tracking. Using your own domain, instead of a shared one, keeps tracked emails out of spam.',
  dailyLimit:
    'The most emails this mailbox sends in a day, across all campaigns. Keep new mailboxes low (about 20 to 30) and raise slowly.',
  sentToday: 'Emails this mailbox has sent today, out of its daily limit.',
  mailboxStatus:
    'Whether the mailbox is connected and sending. If it says it needs reconnecting, sign in to it again so campaigns can keep using it.',
  leadIcpRole: "The person's job title or role, used to check they fit your ideal customer.",
  leadCrmStage:
    'Where this person is in your sales process, from new lead through Interested and Meeting booked to Won or Lost. Replies update it automatically.',
  leadEsp:
    "The email service this person's address uses, such as Google or Microsoft. Used to send from a matching mailbox.",
  leadVerified:
    'Result of checking the address before sending. Valid is safe to email, Catch-all means the company accepts any address so it may still bounce, Invalid will bounce.',
  leadCampaigns: 'How many campaigns this person is in.',
} as const;

export type EmailHelpKey = keyof typeof EMAIL_HELP;
