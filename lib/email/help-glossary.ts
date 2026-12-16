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
} as const;

export type EmailHelpKey = keyof typeof EMAIL_HELP;
