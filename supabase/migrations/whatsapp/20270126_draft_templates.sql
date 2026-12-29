-- A waiting WhatsApp reply can be an approved template (a "send a template" or "follow up later" rule):
-- the template and its filled-in values are kept with the draft, so what a person approves is what goes.
-- Until this has run, such drafts can't be saved and the team is told instead.
-- Safe to run more than once.
alter table public.whatsapp_ai_drafts add column if not exists template jsonb;
