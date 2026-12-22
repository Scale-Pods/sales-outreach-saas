-- Add nullable template payload to whatsapp_ai_drafts for scheduled/drafted template actions.
-- Safe to run multiple times.

alter table public.whatsapp_ai_drafts
  add column if not exists template jsonb;
