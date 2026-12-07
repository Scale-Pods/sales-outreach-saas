-- Migration 024: Slice 22 Two-Stage Inbound Triage Telemetry
ALTER TABLE public.ai_agent_runs
  ADD COLUMN IF NOT EXISTS classifier_model text,
  ADD COLUMN IF NOT EXISTS draft_model text,
  ADD COLUMN IF NOT EXISTS confidence numeric(5,4);

ALTER TABLE public.ai_reply_drafts
  ADD COLUMN IF NOT EXISTS classifier_model text,
  ADD COLUMN IF NOT EXISTS draft_model text;

ALTER TABLE public.ai_reply_drafts
  DROP CONSTRAINT IF EXISTS ai_reply_drafts_detected_intent_check;

ALTER TABLE public.ai_reply_drafts
  ADD CONSTRAINT ai_reply_drafts_detected_intent_check
  CHECK (
    detected_intent IS NULL OR detected_intent IN (
      'lead',
      'interested',
      'meeting_booked',
      'question',
      'objection',
      'won',
      'out_of_office',
      'wrong_person',
      'not_interested',
      'unsubscribe'
    )
  );
