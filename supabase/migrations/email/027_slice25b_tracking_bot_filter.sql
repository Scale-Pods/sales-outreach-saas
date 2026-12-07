-- Slice 25B: Tracking Integrity Bot / Prefetcher Filtering
-- Adds is_bot and bot_reason flags to email_tracking_events so security scanners
-- (Proofpoint, Mimecast, Barracuda, SafeLinks) and <5s prefetches are excluded from human engagement metrics.

ALTER TABLE public.email_tracking_events
  ADD COLUMN IF NOT EXISTS is_bot boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bot_reason text;

CREATE INDEX IF NOT EXISTS idx_email_tracking_events_human
  ON public.email_tracking_events (campaign_id, event_type, is_bot, occurred_at DESC);
