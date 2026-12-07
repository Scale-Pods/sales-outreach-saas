-- Migration 026: Slice 25A Global Schedule Integrity & Business-Hours Defaults

-- 1. Allow explicit override toggle when an Exact Date & Time step falls outside Global Dispatch Window
ALTER TABLE public.campaign_steps
  ADD COLUMN IF NOT EXISTS respect_global_window boolean NOT NULL DEFAULT true;

-- 2. Align safe business-hours & human-gap defaults on campaigns table
ALTER TABLE public.campaigns
  ALTER COLUMN send_window_start SET DEFAULT '09:00',
  ALTER COLUMN send_window_end SET DEFAULT '17:00',
  ALTER COLUMN min_delay_seconds SET DEFAULT 60,
  ALTER COLUMN max_delay_jitter_seconds SET DEFAULT 180;
