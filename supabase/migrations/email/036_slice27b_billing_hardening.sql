-- Slice 27B: Out-of-order webhook protection timestamp on workspace_subscriptions

ALTER TABLE public.workspace_subscriptions
  ADD COLUMN IF NOT EXISTS last_webhook_event_at bigint NOT NULL DEFAULT 0;

NOTIFY pgrst, 'reload schema';
