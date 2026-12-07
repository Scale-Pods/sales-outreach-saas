-- ====================================================================
-- Slice 10 E2E Fixes: Minute-Level Step Intervals
-- ====================================================================

alter table public.campaign_steps
  add column if not exists delay_minutes integer not null default 0
  check (delay_minutes >= 0 and delay_minutes <= 59);
