export type AuthType = 'oauth' | 'app_password' | 'custom_imap_smtp' | 'microsoft_oauth';
export type SupabaseEmailProvider = 'google_oauth' | 'google_app_password' | 'custom_imap_smtp' | 'microsoft_oauth';

export interface SupabaseEmailAccount {
  id: string;
  workspace_id: string;
  user_id: string;
  email: string;
  display_name: string | null;
  provider: SupabaseEmailProvider;
  esp_type?: 'google' | 'microsoft' | 'other';
  dns_health?: {
    spf: boolean;
    dmarc: boolean;
    dkim: boolean;
    dkim_selector?: string | null;
    checked_at: string;
    issues: string[];
  } | null;
  dkim_selector?: string | null;
  custom_tracking_domain_id?: string | null;
  signature_html?: string | null;
  sender_first_name?: string | null;
  sender_last_name?: string | null;
  tags?: string[];
  min_wait_minutes?: number;
  slow_ramp_enabled?: boolean;
  slow_ramp_start_limit?: number;
  slow_ramp_increment?: number;
  slow_ramp_started_at?: string | null;
  last_dispatched_at?: string | null;
  reply_to_email?: string | null;
  smtp_host: string | null;
  smtp_port: number | null;
  imap_host: string | null;
  imap_port: number | null;
  imap_enabled?: boolean;
  daily_send_limit: number;
  emails_sent_today: number;
  is_active: boolean;
  status: 'connected' | 'active' | 'paused' | 'needs_reconnect' | 'error' | 'disconnected';
  connection_status?: 'connected' | 'needs_reconnect' | 'paused' | 'error';
  pause_reason?: string | null;
  consecutive_hard_bounces?: number;
  token_expires_at?: string | null;
  key_version?: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConnectedAccount {
  id: string;
  email: string;
  name: string | null;
  picture: string | null;
  status: 'active' | 'revoked' | 'error';
  scope: string | null;
  auth_type: AuthType;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
  daily_send_limit: number;
  emails_sent_today: number;
  last_sent_at: number | null;
  quota_reset_at: number;
  is_active_for_sending: boolean;
}

export interface InternalAccountRecord extends ConnectedAccount {
  refresh_token: string;
  access_token: string | null;
  token_expiry: number | null;
  app_password?: string | null;
  smtp_host?: string | null;
  smtp_port?: number | null;
  smtp_user?: string | null;
  smtp_password?: string | null;
  imap_host?: string | null;
  imap_port?: number | null;
  imap_user?: string | null;
  imap_password?: string | null;
}

export interface OutreachLog {
  id: string;
  account_id: string;
  sender_email: string;
  recipient: string;
  subject: string;
  body_preview: string | null;
  gmail_message_id: string | null;
  gmail_thread_id: string | null;
  status: 'sent' | 'failed';
  error_message: string | null;
  created_at: number;
  campaign_id?: string | null;
  lead_id?: string | null;
  step_order?: number | null;
  variant_id?: string | null;
}

export interface SendEmailPayload {
  accountId: string;
  to: string;
  subject: string;
  body: string;
  isHtml?: boolean;
}

export interface InboxMessageSummary {
  id: string;
  threadId: string;
  accountId: string;
  accountEmail: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  timestamp: number;
  snippet: string;
  labelIds: string[];
  unread: boolean;
  starred: boolean;
}

export interface ThreadMessageItem {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  timestamp: number;
  snippet: string;
  bodyHtml: string;
  bodyPlain: string;
  labelIds: string[];
  messageIdHeader?: string;
}

export interface ThreadDetail {
  id: string;
  historyId?: string;
  messages: ThreadMessageItem[];
}

export interface MailboxProfile {
  emailAddress: string;
  messagesTotal: number;
  threadsTotal: number;
  historyId?: string;
  aliases?: Array<{
    sendAsEmail: string;
    displayName?: string;
    isDefault?: boolean;
    signature?: string;
  }>;
}

export type CampaignStatus = 'draft' | 'active' | 'paused' | 'completed';
export type LeadStatus =
  | 'pending'
  | 'queued'
  | 'sent'
  | 'replied'
  | 'bounced'
  | 'unsubscribed'
  | 'failed';

export type GlobalBlocklistType = 'email' | 'domain';
export type GlobalBlocklistReason = 'unsubscribed' | 'hard_bounce' | 'manual';

export interface GlobalBlocklistItem {
  id: string;
  workspace_id: string;
  value: string;
  type: GlobalBlocklistType;
  reason: GlobalBlocklistReason;
  created_at: number;
}

export type EmailEventType = 'replied' | 'bounced' | 'unsubscribed';

export interface EmailEvent {
  id: string;
  workspace_id: string;
  campaign_id: string | null;
  lead_id: string | null;
  email_account_id: string | null;
  event_type: EmailEventType;
  message_id: string | null;
  in_reply_to: string | null;
  subject: string | null;
  snippet: string | null;
  raw_payload: string | null;
  created_at: number;
}

export interface StepVariant {
  id: string;
  subject: string;
  body: string;
  weight: number;
}

export interface CampaignStep {
  id: string;
  campaign_id: string;
  step_order: number;
  delay_days: number;
  variants: StepVariant[];
  text_only: boolean;
  created_at: number;
}

export interface Campaign {
  id: string;
  workspace_id: string;
  name: string;
  status: CampaignStatus;
  subject_template: string;
  body_template: string;
  timezone: string;
  send_days: string[]; // e.g. ['mon', 'tue', 'wed', 'thu', 'fri']
  send_window_start: string; // '09:00'
  send_window_end: string; // '18:00'
  min_delay_seconds: number;
  max_delay_seconds: number;
  created_at: number;
  updated_at: number;
  assigned_account_ids?: string[];
  steps?: CampaignStep[];
  stop_on_reply?: boolean;
  auto_pause_bounce_rate?: number;
  min_sends_for_bounce_check?: number;
  pause_reason?: string | null;
  insert_unsubscribe_header?: boolean;
  stats?: {
    total_leads: number;
    sent: number;
    replied: number;
    bounced: number;
  };
  leads_count?: {
    total: number;
    pending: number;
    queued: number;
    sent: number;
    replied?: number;
    bounced?: number;
    unsubscribed?: number;
    failed: number;
  };
}

export interface CampaignLead {
  id: string;
  campaign_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  custom_fields: Record<string, any>;
  status: LeadStatus;
  assigned_account_id: string | null;
  sent_at: number | null;
  message_id: string | null;
  error_message: string | null;
  created_at: number;
  current_step_order: number;
  next_send_at: number | null;
  thread_id: string | null;
  root_message_id: string | null;
  last_message_id: string | null;
  replied_at?: number | null;
  bounced_at?: number | null;
  unsubscribed_at?: number | null;
  crm_status?: CrmStatus;
  crm_notes?: string | null;
  crm_updated_at?: number | null;
}

export type CrmStatus =
  | 'none'
  | 'interested'
  | 'meeting_booked'
  | 'not_interested'
  | 'out_of_office'
  | 'wrong_person';

export type UniboxDirection = 'outbound' | 'inbound';

export interface UniboxMessage {
  id: string;
  workspace_id: string;
  email_account_id: string;
  campaign_id: string | null;
  lead_id: string | null;
  thread_key: string;
  direction: UniboxDirection;
  from_email: string;
  to_email: string;
  subject: string | null;
  body_html: string | null;
  body_text: string | null;
  message_id: string | null;
  in_reply_to: string | null;
  is_read: boolean;
  received_at: number | null;
  created_at: number;
}

export interface UniboxThreadSummary {
  thread_key: string;
  subject: string;
  snippet: string;
  lead_id: string | null;
  lead_email: string;
  lead_name: string;
  lead_company: string | null;
  crm_status: CrmStatus;
  crm_notes: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  email_account_id: string;
  account_email: string;
  last_message_at: number;
  last_direction: UniboxDirection;
  unread_count: number;
  total_messages: number;
}

export interface Webhook {
  id: string;
  workspace_id: string;
  name: string;
  url: string;
  secret: string;
  events: string[];
  is_active: boolean;
  created_at: number;
  deliveries_count?: number;
  last_delivery_status?: number | null;
}

export interface WebhookDelivery {
  id: string;
  webhook_id: string;
  event_type: string;
  payload: any;
  status_code: number | null;
  response_body: string | null;
  delivered_at: number;
  webhook_name?: string;
}

export interface CreateStepPayload {
  step_order?: number;
  delay_days?: number;
  variants: StepVariant[];
  text_only?: boolean;
}

export interface UpdateStepPayload {
  step_order?: number;
  delay_days?: number;
  variants?: StepVariant[];
  text_only?: boolean;
}

export interface CreateCampaignPayload {
  name: string;
  subject_template: string;
  body_template: string;
  timezone?: string;
  send_days?: string[];
  send_window_start?: string;
  send_window_end?: string;
  min_delay_seconds?: number;
  max_delay_seconds?: number;
  account_ids?: string[];
  stop_on_reply?: boolean;
  auto_pause_bounce_rate?: number;
  min_sends_for_bounce_check?: number;
  insert_unsubscribe_header?: boolean;
}

export interface UpdateCampaignPayload {
  name?: string;
  subject_template?: string;
  body_template?: string;
  timezone?: string;
  send_days?: string[];
  send_window_start?: string;
  send_window_end?: string;
  min_delay_seconds?: number;
  max_delay_seconds?: number;
  account_ids?: string[];
  status?: CampaignStatus;
  stop_on_reply?: boolean;
  auto_pause_bounce_rate?: number;
  min_sends_for_bounce_check?: number;
  pause_reason?: string | null;
  insert_unsubscribe_header?: boolean;
}

export interface LeadInput {
  email: string;
  first_name?: string;
  last_name?: string;
  company?: string;
  custom_fields?: Record<string, any>;
}

export interface CustomTrackingDomainRecord {
  id: string;
  workspace_id: string;
  domain: string;
  cname_target: string;
  status: 'pending' | 'verified' | 'failed';
  last_checked_at: string | null;
  created_at: string;
}

export const DEFAULT_CNAME_TARGET = 'track.scalepods.tech';

export interface WorkspaceUsageSummary {
  plan_tier: string;
  cycle_resets_at: string;
  inboxes: {
    used: number;
    max: number;
    percent: number;
  };
  leads: {
    used: number;
    max: number;
    percent: number;
  };
  monthly_sends: {
    used: number;
    max: number;
    percent: number;
  };
}

export interface WorkerHeartbeatRecord {
  worker_name: string;
  last_started_at: string | null;
  last_finished_at: string | null;
  status: 'running' | 'ok' | 'error';
  items_processed: number;
  last_error: string | null;
  updated_at: string;
  is_stale?: boolean;
}

