-- 067: Slack alerts for the deliverability agent.
-- slack_webhook_url holds a Slack incoming-webhook URL, encrypted by the app
-- (AES-256-GCM, "enc:gcm:" prefix). The check makes sure a plain URL is never stored.
-- Safe to run more than once.

alter table public.workspace_agents
  add column if not exists slack_webhook_url text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'workspace_agents_slack_webhook_encrypted_check'
      and conrelid = 'public.workspace_agents'::regclass
  ) then
    alter table public.workspace_agents
      add constraint workspace_agents_slack_webhook_encrypted_check
      check (
        slack_webhook_url is null
        or (slack_webhook_url like 'enc:gcm:%' and length(slack_webhook_url) <= 2000)
      ) not valid;
  end if;
end $$;

alter table public.workspace_agents
  validate constraint workspace_agents_slack_webhook_encrypted_check;

comment on column public.workspace_agents.slack_webhook_url is
  'Deliverability alerts: Slack incoming-webhook URL, encrypted by the app. Never returned to the browser.';
