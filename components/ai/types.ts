export interface PendingAttachment {
  id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  kind: 'image' | 'document' | 'audio';
  storage_path: string;
  signed_url?: string | null;
}

export interface StreamStepItem {
  id?: string;
  label: string;
  status: 'running' | 'done' | 'blocked' | 'failed';
  tier?: string;
  durationMs?: number;
  input?: unknown;
  output?: unknown;
  error?: string;
  parallelGroup?: string;
}

import type { DrawerSourceItem as ModalDrawerSourceItem } from '@/components/email/AiDrawerModals';

export type DrawerSourceItem = ModalDrawerSourceItem & {
  domain?: string;
  excerpt?: string;
};

export interface MessageUsageMeta {
  tier: 'free_chat' | 'metered_agent';
  model: string;
  creditsCharged: number;
  creditsRemaining?: number;
  tokens: { input: number; cachedInput: number; output: number; reasoning: number };
  toolSummary: Array<{ name: string; count: number; weight: number }>;
}

export interface MessageRuntimeMeta {
  tier?: 'free_chat' | 'metered_agent';
  usage?: MessageUsageMeta;
  navActions?: Array<{ route: string; label: string; reason?: string }>;
  upgradeAction?: { label: string; prompt: string; confirmMetered: true } | null;
  lowCreditNotice?: boolean;
  sources?: DrawerSourceItem[];
}

export type ActionCardStatus = 'pending' | 'running' | 'executed' | 'cancelled' | 'failed';

export interface PendingActionPayload {
  type: string;
  name?: string;
  campaign_name?: string;
  timezone?: string;
  send_window_start?: string;
  send_window_end?: string;
  assigned_account_emails?: string[];
  steps?: Array<{
    step_order: number;
    delay_days?: number;
    subject?: string;
    body?: string;
    variants?: Array<{ label?: string; subject?: string; body?: string }>;
  }>;
  diff_preview?: Array<{ field: string; before: string; after: string }>;
  operations?: Array<{
    operation?: string;
    name?: string;
    trigger_type?: string;
    subject?: string;
  }>;
  status?: string;
  action?: string;
  emails?: string[];
  lead_ids?: string[];
  target_campaign_name?: string;
  operation?: string;
  mode?: string;
  consequence_note?: string;
  result_route?: string;
  result_label?: string;
  [key: string]: any;
}

export interface AiMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at?: string;
  model_used?: string;
  feedback?: 'up' | 'down' | null;
  attachments?: PendingAttachment[];
  progress_steps?: Array<string | StreamStepItem>;
  sources?: DrawerSourceItem[];
  follow_up_suggestions?: string[];
  pending_action?: PendingActionPayload | null;
  pending_actions?: PendingActionPayload[];
  action_status?: ActionCardStatus;
  action_statuses?: ActionCardStatus[];
  execution_summary?: string | null;
  stopped?: boolean;
}

export function formatActionTitle(pa: PendingActionPayload): string {
  switch (pa.type) {
    // WhatsApp, CRM and Outreach cards carry their own title
    case 'custom_channel_action':
      return String(pa.entity_label || pa.summary || 'Workspace action');
    case 'create_campaign_from_brief':
      return 'Create draft campaign';
    case 'bulk_pause_accounts':
      return `${pa.action === 'pause' ? 'Pause' : 'Activate'} email accounts`;
    case 'update_campaign_steps':
      return `Update sequence steps (${pa.campaign_name || 'Campaign'})`;
    case 'manage_subsequences':
      return `Manage subsequences (${pa.campaign_name || 'Campaign'})`;
    case 'update_campaign_settings':
      return `Update campaign settings (${pa.campaign_name || 'Campaign'})`;
    case 'set_campaign_status':
      return `${pa.status === 'active' ? 'Resume' : 'Pause'} campaign (${pa.campaign_name || 'Campaign'})`;
    case 'update_account_settings':
      return `Update inbox settings (${pa.emails?.length || 0})`;
    case 'lead_crm_action':
      return `Lead CRM: ${String(pa.action || 'update').replace(/_/g, ' ')}`;
    case 'manage_reply_agent':
      return `Reply agent (${pa.operation || 'update'}: ${pa.name || 'AI Reply Agent'})`;
    case 'move_leads_to_campaign':
      return `Move ${pa.lead_ids?.length || 0} lead(s) to ${pa.target_campaign_name || 'campaign'}`;
    default:
      return String(pa.type || 'Workspace action').replace(/_/g, ' ');
  }
}
