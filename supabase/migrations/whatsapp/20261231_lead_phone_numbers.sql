-- Sequential multi-phone fallback for WhatsApp leads (Item 10).
-- Keeps leads.phone_e164 as priority 1; stores optional extra numbers in priority order (default max 3, setting up to 5).
-- Safe to run more than once.

alter table public.leads
  add column if not exists phone_numbers jsonb not null default '[]'::jsonb;

alter table public.campaign_leads
  add column if not exists tried_phones jsonb not null default '[]'::jsonb,
  add column if not exists delivered_phone text;
