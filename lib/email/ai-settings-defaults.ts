/** Where the autopilot choices live in workspace_settings. */
export const EMAIL_REPLY_POLICY_KEY = 'email.ai_replies';
/** 'everyone': autopilot answers every real person. 'careful': only clear cases, the rest wait. */
export type AutopilotAnswers = 'everyone' | 'careful';

/** AI reply settings of a workspace and their starting values. Kept apart from the server code so pages can use it without downloading the database library. */
export interface WorkspaceAiSettings {
  workspace_id: string;
  company_name: string | null;
  offer_summary: string | null;
  tone_guidelines: string | null;
  booking_link: string | null;
  auto_classify_enabled: boolean;
  classify_confidence_threshold: number;
  auto_reply_mode: 'off' | 'draft_only' | 'autopilot';
  max_autopilot_replies_per_thread: number;
  /** kept in workspace_settings, not in workspace_ai_settings; the settings route adds them */
  autopilot_answers?: AutopilotAnswers;
  holding_message?: string;
  updated_at?: string;
}

export const DEFAULT_AI_SETTINGS: Omit<WorkspaceAiSettings, 'workspace_id'> = {
  // Customer-facing copy must never default to another company's name, pitch
  // or booking link: unset fields stay null and drafts simply leave them out.
  company_name: null,
  offer_summary: null,
  tone_guidelines: 'Concise, helpful, human B2B tone. No fluff.',
  booking_link: null,
  auto_classify_enabled: true,
  classify_confidence_threshold: 0.8,
  auto_reply_mode: 'draft_only',
  max_autopilot_replies_per_thread: 5,
};
