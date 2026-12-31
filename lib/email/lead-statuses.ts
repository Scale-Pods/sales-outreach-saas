/**
 * The statuses a campaign lead can hold: the same values the database accepts
 * (campaign_leads_status_check and campaign_leads_crm_status_check). The edit form and the save
 * route both read these, so a choice on screen can always be saved.
 */
export const CAMPAIGN_LEAD_STATUSES = [
  { value: 'pending', label: 'Pending' },
  { value: 'queued', label: 'Queued' },
  { value: 'sent', label: 'Sent' },
  { value: 'replied', label: 'Replied' },
  { value: 'auto_replied', label: 'Auto-replied' },
  { value: 'bounced', label: 'Bounced' },
  { value: 'unsubscribed', label: 'Unsubscribed' },
  { value: 'failed', label: 'Failed' },
] as const;

export const CRM_STAGES = [
  { value: 'lead', label: 'Lead' },
  { value: 'interested', label: 'Interested' },
  { value: 'meeting_booked', label: 'Meeting Booked' },
  { value: 'meeting_completed', label: 'Meeting Completed' },
  { value: 'won', label: 'Won' },
  { value: 'out_of_office', label: 'Out of Office' },
  { value: 'wrong_person', label: 'Wrong Person' },
  { value: 'not_interested', label: 'Not Interested' },
  { value: 'unsubscribe', label: 'Unsubscribe' },
  { value: 'lost', label: 'Lost' },
] as const;
