import { z } from 'zod';

/**
 * Strips accidental markdown code fences that LLMs sometimes wrap around HTML/text bodies.
 */
export function sanitizeEmailMarkup(text: string): string {
  if (!text) return '';
  return text
    .replace(/^```(?:html|text|markdown)?\s*\r?\n?/i, '')
    .replace(/\r?\n?```\s*$/i, '')
    .trim();
}

export const VALID_CRM_STATUSES = [
  'lead',
  'interested',
  'meeting_booked',
  'meeting_completed',
  'won',
  'out_of_office',
  'wrong_person',
  'not_interested',
  'unsubscribe',
  'lost',
] as const;

export const VariantSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1).optional(),
  label: z.string().min(1).default('Variant A'),
  weight: z.number().min(1).max(100).default(100),
  subject: z.string(),
  body: z.string().min(1),
});

export const SequenceStepInputSchema = z.object({
  step_order: z.number().int().min(1).max(20),
  delay_days: z.number().int().min(0).max(365).default(0),
  delay_hours: z.number().int().min(0).max(23).default(0),
  delay_minutes: z.number().int().min(0).max(59).default(0),
  schedule_mode: z.enum(['relative', 'window', 'exact']).default('relative'),
  allowed_days: z.array(z.string()).optional(),
  window_start: z.string().optional(),
  window_end: z.string().optional(),
  exact_send_at: z.string().nullable().optional(),
  respect_global_window: z.boolean().optional(),
  text_only: z.boolean().default(false),
  variants: z.array(VariantSchema).min(1),
});

export const CreateCampaignActionSchema = z.object({
  type: z.literal('create_campaign_from_brief'),
  name: z.string().min(1),
  timezone: z.string().default('Asia/Kolkata'),
  send_days: z.array(z.string()).min(1).default(['mon', 'tue', 'wed', 'thu', 'fri']),
  send_window_start: z.string().default('09:00'),
  send_window_end: z.string().default('17:00'),
  min_delay_seconds: z.number().int().min(10).default(120),
  max_delay_seconds: z.number().int().min(10).default(300),
  assigned_account_ids: z.array(z.string()).default([]),
  assigned_account_emails: z.array(z.string()).default([]),
  steps: z.array(SequenceStepInputSchema).min(1).max(20),
  summary: z.string().optional(),
});

export const DiffPreviewRowSchema = z.object({
  field: z.string(),
  before: z.string(),
  after: z.string(),
});

export type DiffPreviewRow = z.infer<typeof DiffPreviewRowSchema>;

export const UpdateCampaignStepsActionSchema = z.object({
  type: z.literal('update_campaign_steps'),
  campaign_id: z.string().uuid(),
  campaign_name: z.string().min(1),
  mode: z.enum(['append', 'replace']).default('append'),
  timezone: z.string().optional(),
  status: z.enum(['draft', 'active', 'paused']).optional(),
  steps: z.array(SequenceStepInputSchema).min(1).max(20),
  diff_preview: z.array(DiffPreviewRowSchema).optional(),
  summary: z.string().optional(),
});

export const SubsequenceOperationSchema = z.object({
  operation: z.enum(['create', 'update', 'pause', 'resume', 'delete']),
  subsequence_id: z.string().uuid().optional(),
  name: z.string().min(1).optional(),
  status: z.enum(['draft', 'active', 'paused']).optional(),
  trigger_type: z
    .enum(['crm_status', 'keyword', 'reply_keyword', 'ooo_resume', 'ooo'])
    .optional(),
  trigger_crm_statuses: z.array(z.enum(VALID_CRM_STATUSES)).optional(),
  trigger_keywords: z.array(z.string().min(1)).optional(),
  delay_days: z.number().int().min(0).max(365).default(0),
  delay_hours: z.number().int().min(0).max(23).default(0),
  delay_minutes: z.number().int().min(0).max(59).default(0),
  subject: z.string().nullable().optional(),
  body: z.string().optional(),
});

export const ManageSubsequencesActionSchema = z.object({
  type: z.literal('manage_subsequences'),
  campaign_id: z.string().uuid(),
  campaign_name: z.string().min(1),
  operations: z.array(SubsequenceOperationSchema).min(1).max(20),
  summary: z.string().optional(),
});

export const UpdateCampaignSettingsActionSchema = z.object({
  type: z.literal('update_campaign_settings'),
  campaign_id: z.string().uuid(),
  campaign_name: z.string().min(1),
  settings: z.object({
    timezone: z.string().optional(),
    send_days: z.array(z.string()).optional(),
    send_window_start: z.string().optional(),
    send_window_end: z.string().optional(),
    min_delay_seconds: z.number().int().min(10).optional(),
    max_delay_seconds: z.number().int().min(10).optional(),
    max_delay_jitter_seconds: z.number().int().min(10).optional(),
    stop_on_reply: z.boolean().optional(),
    insert_unsubscribe_header: z.boolean().optional(),
    auto_pause_on_high_bounce: z.boolean().optional(),
    bounce_rate_threshold: z.number().min(0.5).max(50).optional(),
    auto_pause_bounce_rate: z.number().min(0.5).max(50).optional(),
    min_sends_before_bounce_check: z.number().int().min(1).max(10000).optional(),
    enable_esp_matching: z.boolean().optional(),
    skip_invalid_leads: z.boolean().optional(),
    skip_if_in_other_campaign: z.boolean().optional(),
    track_opens: z.boolean().optional(),
    track_clicks: z.boolean().optional(),
    text_only_first_touch: z.boolean().optional(),
    include_physical_address: z.boolean().optional(),
    auto_suppress_crm_statuses: z
      .array(z.enum(['unsubscribe', 'wrong_person', 'not_interested', 'lost']))
      .optional(),
    auto_blocklist_on_suppress: z.boolean().optional(),
    stop_on_auto_reply: z.boolean().optional(),
    stop_company_on_reply: z.boolean().optional(),
    assigned_account_ids: z.array(z.string().uuid()).optional(),
    assigned_account_emails: z.array(z.string()).optional(),
  }),
  diff_preview: z.array(DiffPreviewRowSchema).optional(),
  summary: z.string().optional(),
});

export const SetCampaignStatusActionSchema = z.object({
  type: z.literal('set_campaign_status'),
  campaign_id: z.string().uuid(),
  campaign_name: z.string().min(1),
  status: z.enum(['draft', 'active', 'paused']),
  diff_preview: z.array(DiffPreviewRowSchema).optional(),
  summary: z.string().optional(),
});

export const BulkPauseAccountsActionSchema = z.object({
  type: z.literal('bulk_pause_accounts'),
  action: z.enum(['pause', 'activate']),
  account_ids: z.array(z.string().uuid()).min(1),
  emails: z.array(z.string()).min(1),
  consequence_note: z.string().optional(),
});

export const UpdateAccountSettingsActionSchema = z.object({
  type: z.literal('update_account_settings'),
  account_ids: z.array(z.string().uuid()).min(1),
  emails: z.array(z.string()).min(1),
  is_active: z.boolean().optional(),
  daily_send_limit: z.number().int().min(1).max(500).optional(),
  min_wait_minutes: z.number().int().min(0).max(1440).optional(),
  slow_ramp_enabled: z.boolean().optional(),
  slow_ramp_start_limit: z.number().int().min(1).max(100).optional(),
  slow_ramp_increment: z.number().int().min(1).max(50).optional(),
  summary: z.string().optional(),
});

export const LeadCrmActionSchema = z.object({
  type: z.literal('lead_crm_action'),
  action: z.enum([
    'set_crm_status',
    'pause_leads',
    'resume_leads',
    'remove_from_campaign',
    'add_to_blocklist',
  ]),
  campaign_id: z.string().uuid().optional(),
  campaign_name: z.string().optional(),
  lead_emails: z.array(z.string()).default([]),
  blocklist_entries: z
    .array(
      z.object({
        value: z.string().min(1),
        type: z.enum(['email', 'domain']).default('email'),
        reason: z.enum(['manual', 'unsubscribed', 'hard_bounce']).default('manual'),
      })
    )
    .default([]),
  crm_status: z.enum(VALID_CRM_STATUSES).optional(),
  summary: z.string().optional(),
});

export const ManageReplyAgentActionSchema = z.object({
  type: z.literal('manage_reply_agent'),
  operation: z.enum(['create', 'update', 'activate', 'pause']),
  agent_id: z.string().uuid().optional(),
  name: z.string().min(1).default('AI Reply Agent'),
  mode: z.enum(['review', 'autopilot']).default('review'),
  campaign_scope: z.enum(['all', 'selected']).default('selected'),
  campaign_ids: z.array(z.string().uuid()).default([]),
  campaign_names: z.array(z.string()).default([]),
  skip_ooo: z.boolean().default(true),
  skip_auto_replies: z.boolean().default(true),
  skip_not_interested: z.boolean().default(true),
  max_auto_replies_per_lead: z.number().int().min(1).max(10).default(2),
  calendar_link: z.string().nullable().optional(),
  tone_instructions: z.string().nullable().optional(),
  escalation_email: z.string().nullable().optional(),
  summary: z.string().optional(),
});

export const MoveLeadsToCampaignActionSchema = z.object({
  type: z.literal('move_leads_to_campaign'),
  target_campaign_id: z.string().uuid(),
  target_campaign_name: z.string().min(1),
  source_campaign_id: z.string().uuid().optional().nullable(),
  source_campaign_name: z.string().optional().nullable(),
  lead_ids: z.array(z.string().uuid()).min(1).max(500),
  lead_emails: z.array(z.string()).optional(),
  diff_preview: z.array(DiffPreviewRowSchema).optional(),
  summary: z.string().optional(),
});

export const CustomChannelActionSchema = z.object({
  type: z.literal('custom_channel_action'),
  channel: z.string().min(1).max(60),
  action_name: z.string().min(1).max(120),
  entity_id: z.string().max(120).optional().nullable(),
  entity_label: z.string().max(240).optional().nullable(),
  payload: z.record(z.string(), z.any()).default({}),
  diff_preview: z.array(DiffPreviewRowSchema).optional(),
  summary: z.string().optional(),
});

export const PendingActionSchema = z.discriminatedUnion('type', [
  CreateCampaignActionSchema,
  UpdateCampaignStepsActionSchema,
  ManageSubsequencesActionSchema,
  UpdateCampaignSettingsActionSchema,
  SetCampaignStatusActionSchema,
  BulkPauseAccountsActionSchema,
  UpdateAccountSettingsActionSchema,
  LeadCrmActionSchema,
  ManageReplyAgentActionSchema,
  MoveLeadsToCampaignActionSchema,
  CustomChannelActionSchema,
]);

export type PendingAction = z.infer<typeof PendingActionSchema>;
